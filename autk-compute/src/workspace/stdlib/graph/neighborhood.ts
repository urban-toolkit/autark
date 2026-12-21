import type { GpuMatrix, GpuWorkspace } from '../../workspace';
import type { GpuNeighborhood } from '../spatial/neighbors';

/** Dense rows of neighbor IDs (KNN) or sparse rows (radius search). */
export type Neighborhood = GpuMatrix | GpuNeighborhood;
export type NeighborReduction = 'sum' | 'mean' | 'min' | 'max' | 'mode';
export interface NeighborReductionOptions {
    /** One f32 weight per edge in index order. Only sum and mean accept weights. */
    weights?: GpuMatrix;
    /** One nonzero u32 flag per eligible source row. */
    mask?: GpuMatrix;
    /** Value for rows with no eligible neighbors. Defaults to zero. */
    empty?: number;
}

export function checkMask(mask: GpuMatrix | undefined, rows: number) {
    if (mask && (mask.kind !== 'u32' || mask.rows !== rows || mask.cols !== 1))
        throw new Error('Expected one u32 mask flag per source row.');
}

/** The same row bounds and bindings serve both graph formats. */
export function adjacency(graph: Neighborhood) {
    const sparse = 'offsets' in graph;
    const ids = sparse ? graph.indices : graph;
    if (ids && ids.kind !== 'u32') throw new Error('Expected u32 neighbor indices.');
    if (!sparse)
        return {
            rows: graph.rows,
            inputs: [graph],
            indices: 'x0',
            bounds: `let begin=row*${graph.cols}u; let end=begin+${graph.cols}u;`,
        };
    const { offsets } = graph;
    if (offsets.kind !== 'u32' || offsets.cols !== 1 || offsets.rows < 2)
        throw new Error('Expected a u32 offset per row and a final edge count.');
    const n = ids ? ids.rows * ids.cols : 0;
    return {
        rows: offsets.rows - 1,
        inputs: ids ? [offsets, ids] : [offsets],
        indices: ids ? 'x1' : 'x0',
        bounds: `let begin=min(x0[row],${n}u); let end=clamp(x0[row+1u],begin,${n}u);`,
    };
}

export function degree(gpu: GpuWorkspace, graph: Neighborhood) {
    const { inputs, rows, bounds } = adjacency(graph);
    return gpu.map({ inputs, rows, cols: 1, kind: 'u32', body: `${bounds} return end-begin;` });
}

export function neighborReduce(
    gpu: GpuWorkspace,
    values: GpuMatrix,
    graph: Neighborhood,
    op: NeighborReduction,
    { mask, weights, empty = 0 }: NeighborReductionOptions,
) {
    if (values.kind !== 'f32' || !Number.isFinite(Math.fround(empty)))
        throw new Error('Expected f32 values and a finite empty result.');
    checkMask(mask, values.rows);
    const { inputs, rows, bounds, indices } = adjacency(graph);
    const weight = 'x' + inputs.length;
    if (weights) {
        const ids = 'offsets' in graph ? graph.indices : graph;
        if (op !== 'sum' && op !== 'mean') throw new Error('Edge weights require sum or mean.');
        if (!ids || weights.kind !== 'f32' || weights.rows * weights.cols !== ids.rows * ids.cols)
            throw new Error('Expected one f32 weight per edge.');
        inputs.push(weights);
    }
    const data = 'x' + inputs.length;
    inputs.push(values);
    const flags = 'x' + inputs.length;
    if (mask) inputs.push(mask);
    const sample = (j: string) => `
        let id=${indices}[${j}];
        if(id>=${values.rows}u${mask ? ' || ' + flags + '[id]==0u' : ''}){continue;}
        let v=${data}[id*${values.cols}u+col];`;
    // Voting on small neighborhoods needs no global category dictionary. Ties
    // resolve to the lowest numeric label, independently of traversal order.
    const combine: Record<NeighborReduction, string> = {
        sum: weights ? `result+=${weight}[j]*v;` : 'result+=v;',
        mean: weights ? `result+=${weight}[j]*v; total+=${weight}[j];` : 'result+=v;',
        min: 'result=select(min(result,v),v,count==0u);',
        max: 'result=select(max(result,v),v,count==0u);',
        mode: `
            let label=v;
            var votes=0u;
            for(var other=begin;other<end;other++){
                ${sample('other')}
                votes+=u32(v==label);
            }
            if(votes>best || (votes==best && label<result)){result=label;best=votes;}
            if(best>(end-begin)/2u){return result;}`,
    };
    if (!Object.prototype.hasOwnProperty.call(combine, op)) throw new Error('Invalid neighborhood reduction.');
    return gpu.map({
        inputs,
        rows,
        cols: values.cols,
        body: `
        ${bounds}
        var result=0.0; var total=0.0; var count=0u; var best=0u;
        for(var j=begin;j<end;j++){
            ${sample('j')}
            ${combine[op]}
            count++;
        }
        if(${weights && op === 'mean' ? 'total==0.0' : 'count==0u'}){return ${Math.fround(empty).toExponential()};}
        return ${op === 'mean' ? (weights ? 'result/total' : 'result/f32(count)') : 'result'};`,
    });
}
