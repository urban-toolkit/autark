import { squaredDistance } from './distances';
import { leafSize, boundAxes } from './indexing/bvh/layout';
import type { GpuMatrix, GpuWorkspace } from '../../workspace';
import { buildPointTree, chooseStrategy, type PointTree, type SpatialStrategy } from './indexing/spatial-index';
import { outputSize, scan } from '../ordering/scan';
import { pointLayout } from './indexing/bvh/points';

interface SearchOptions {
    /** Omit to search the input itself, excluding each query's own row. */
    reference?: GpuMatrix;
    /** Defaults to automatic selection. All strategies are exact. */
    strategy?: SpatialStrategy;
}

export interface NeighborOptions extends SearchOptions {
    /** Number of reference row indices to return per query. Defaults to one. */
    k?: number;
}

export interface RadiusOptions extends SearchOptions {
    /** Inclusive Euclidean radius in input coordinate units. */
    radius: number;
}

export interface GpuNeighborhood {
    /** Start of each row followed by the total number of neighbors. */
    offsets: GpuMatrix;
    /** Unordered reference indices, or null when the entire result is empty. */
    indices: GpuMatrix | null;
}

export interface GpuSpatialIndex {
    /** Omit queries to exclude each indexed row from its own neighborhood. */
    nearestNeighbors(options?: { queries?: GpuMatrix; k?: number }): Promise<GpuMatrix>;
    radiusNeighbors(options: { queries?: GpuMatrix; radius: number }): Promise<GpuNeighborhood>;
    /** Release the index early. The original points and results remain usable. */
    release(): void;
}

export interface TopKOptions {
    k: number;
    /** Descending selects the largest values first. */
    order?: 'asc' | 'desc';
}

async function search(
    gpu: GpuWorkspace,
    input: GpuMatrix,
    { reference, strategy }: SearchOptions,
    maxBytes: number,
    prepared?: PointTree,
) {
    const points = reference ?? input;
    const score = squaredDistance(input, points);
    const method = chooseStrategy(points, input.rows, maxBytes, strategy);
    const tree =
        prepared ?? (method === 'brute-force' ? undefined : await buildPointTree(gpu, points, { strategy: method }));
    return {
        inputs: tree ? [input, points, tree.order, tree.nodes] : [input, points],
        count: points.rows,
        score,
        skipSelf: !reference,
        indexed: !!tree,
    };
}

interface Candidates {
    inputs: GpuMatrix[];
    count: number;
    score: string;
    skipSelf?: boolean;
    indexed?: boolean;
}

// Both KNN and radius passes visit exactly the same candidates. An indexed self
// query starts with a nearby window to tighten its bound before the root test.
function visit({ inputs, count, score, skipSelf, indexed }: Candidates, accept: string, limit: string, seed = false) {
    const test = `${skipSelf ? 'if(c==row){continue;}' : ''}
        ${score}
        ${accept}`;
    if (!indexed) return `for(var c=0u;c<${count}u;c++){${test}}`;
    const cols = inputs[0].cols;
    const warm = seed && skipSelf;
    const window = 2 * leafSize;
    // Round the pruning bound down to allow for differences in f32 contraction.
    // The final inclusion test uses the unmodified squared distance.
    return `
        ${
            warm
                ? `let first=(query/${window}u)*${window}u;
        let last=min(first+${window}u,${count}u);
        for(var j=first;j<last;j++){let c=order[j];${test}}`
                : ''
        }
        var cursor=0u;
        while(cursor<arrayLength(&nodes)){
            let node=nodes[cursor];
            if(node.lo[0]>node.hi[0]){cursor=node.skip;continue;}
            var bound=0.0;
            for(var axis=0u;axis<${boundAxes(cols)}u;axis++){
                let x=x0[row*${cols}u+axis];
                let gap=max(0.0,max(node.lo[axis]-x,x-node.hi[axis]));
                bound+=gap*gap;
            }
            if(bound*0.99999>(${limit})){cursor=node.skip;continue;}
            cursor++;
            let begin=firstItem(node);
            ${warm ? 'if(begin>=first && begin<last){continue;}' : ''}
            let end=begin+itemCount(node);
            for(var j=begin;j<end;j++){
                let c=order[j];
                ${test}
            }
        }`;
}

async function perQuery(
    gpu: GpuWorkspace,
    source: Candidates,
    outputs: GpuMatrix[],
    body: string,
    radius?: GpuMatrix,
    offsets?: GpuMatrix,
) {
    const { inputs, indexed, skipSelf } = source;
    const rows = inputs[0].rows;
    const groups = Math.min(65535, Math.ceil(rows / 64));
    const matrices = [...inputs];
    const names = indexed ? ['x0', 'x1', 'order', 'nodes'] : inputs.map((_, i) => 'x' + i);
    if (radius) {
        matrices.push(radius);
        names.push('radiusSquared');
    }
    if (offsets) {
        matrices.push(offsets);
        names.push('offsets');
    }
    const bindings = [...matrices, ...outputs];
    const shader = `
        ${indexed ? pointLayout(inputs[0].cols) : ''}
        ${bindings
            .map((x, i) => {
                const name = names[i] ?? 'out' + (i - matrices.length);
                const access = i < matrices.length ? 'read' : 'read_write';
                return `@group(0) @binding(${i}) var<storage,${access}> ${name}:array<${name === 'nodes' ? 'Node' : x.kind}>;`;
            })
            .join('\n')}
        @compute @workgroup_size(64) fn main(@builtin(global_invocation_id) id:vec3u){
            for(var query=id.x;query<${rows}u;query+=${groups * 64}u){
                let row=${indexed && skipSelf ? 'order[query]' : 'query'};
                ${body}
            }
        }`;
    await gpu.pass({ shader, workgroups: groups, bindings, writable: outputs });
}

export async function nearestNeighbors(
    gpu: GpuWorkspace,
    input: GpuMatrix,
    options: NeighborOptions,
    maxBytes: number,
    prepared?: PointTree,
) {
    const { k = 1, reference } = options;
    checkK(k, (reference ?? input).rows - Number(!reference));
    return selectRows(gpu, await search(gpu, input, options, maxBytes, prepared), k, '<');
}

export async function radiusNeighbors(
    gpu: GpuWorkspace,
    input: GpuMatrix,
    options: RadiusOptions,
    maxBytes: number,
    prepared?: PointTree,
): Promise<GpuNeighborhood> {
    const { radius } = options;
    const squared = Math.fround(radius * radius);
    if (!Number.isFinite(radius) || radius < 0 || !Number.isFinite(squared))
        throw new RangeError('Expected a nonnegative radius with finite f32 square.');
    const source = await search(gpu, input, options, maxBytes, prepared);
    const parameter = await gpu.upload(new Float32Array([squared]));
    const limit = 'radiusSquared[0]';
    const inside = (action: string) => visit(source, `if(score<=${limit}){${action}}`, limit);
    const counts = await gpu.zeros(input.rows + 1, 1, 'u32');
    await perQuery(gpu, source, [counts], `var n=0u;${inside('n++;')}out0[row]=n;`, parameter);
    const offsets = await scan(gpu, counts, { exclusive: true }, true);
    const edges = await outputSize(gpu, offsets);
    if (!edges) return { offsets, indices: null };
    const indices = await gpu.zeros(edges, 1, 'u32');
    await perQuery(gpu, source, [indices], `var pos=offsets[row];${inside('out0[pos]=c;pos++;')}`, parameter, offsets);
    return { offsets, indices };
}

export function topK(gpu: GpuWorkspace, input: GpuMatrix, { k, order = 'desc' }: TopKOptions) {
    if (input.kind !== 'f32' || (order !== 'asc' && order !== 'desc'))
        throw new Error('Expected f32 scores and asc or desc order.');
    checkK(k, input.cols);
    return selectRows(
        gpu,
        { inputs: [input], count: input.cols, score: `let score=x0[row*${input.cols}u+c];` },
        k,
        order === 'asc' ? '<' : '>',
    );
}

function checkK(k: number, eligible: number) {
    if (!Number.isSafeInteger(k) || k < 1 || k > eligible)
        throw new RangeError('Expected k between one and the number of eligible candidates.');
}

// Keep only k winners. Traversal order may vary, so compare original row IDs on ties.
async function selectRows(gpu: GpuWorkspace, source: Candidates, k: number, better: '<' | '>') {
    const { inputs, count } = source;
    const { rows } = inputs[0];
    const indices = await gpu.zeros(rows, k, 'u32');
    // If all points coincide every distance ties. Emit original IDs directly.
    const coincident =
        source.indexed && inputs[0].cols <= boundAxes(inputs[0].cols)
            ? `
        var same=true;
        for(var a=0u;a<${inputs[0].cols}u;a++){
            if(nodes[0].lo[a]!=nodes[0].hi[a]){same=false;break;}
        }
        if(same){
            for(var j=0u;j<${k}u;j++){
                out${k === 1 ? 0 : 1}[row*${k}u+j]=j${source.skipSelf ? '+u32(j>=row)' : ''};
            }
            continue;
        }`
            : '';
    if (k === 1) {
        const loop = visit(
            source,
            `
            if(index==${count}u || score ${better} best || (score==best && c<index)){
                best=score;index=c;
            }`,
            'best',
            true,
        );
        await perQuery(
            gpu,
            source,
            [indices],
            `
            ${coincident}
            var best=bitcast<f32>(0x7f7fffffu);
            var index=${count}u;
            ${loop}
            out0[row]=index;`,
        );
        return indices;
    }
    const scores = await gpu.zeros(rows, k);
    const loop = visit(
        source,
        `
        var pos=filled;
        while(pos>0u){
            let prev=start+pos-1u;
            if(!(score ${better} out0[prev] || (score==out0[prev] && c<out1[prev]))){break;}
            if(pos<${k}u){
                out0[start+pos]=out0[prev];
                out1[start+pos]=out1[prev];
            }
            pos--;
        }
        if(pos<${k}u){
            out0[start+pos]=score;
            out1[start+pos]=c;
            filled=min(filled+1u,${k}u);
        }`,
        `select(bitcast<f32>(0x7f7fffffu),out0[start+${k - 1}u],filled==${k}u)`,
        true,
    );
    await perQuery(
        gpu,
        source,
        [scores, indices],
        `
        ${coincident}
        let start=row*${k}u;
        var filled=0u;
        ${loop}`,
    );
    return indices;
}
