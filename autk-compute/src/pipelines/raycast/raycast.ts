import bvhLayout from '../../workspace/stdlib/spatial/indexing/bvh/shaders/bvh.wgsl?raw';
import type { RaySceneInput } from '../triangle-scene';
import { GpuWorkspace, internal, type GpuMatrix } from '../../workspace/workspace';
import traversal from './shaders/raycast.wgsl?raw';

import type { PreparedRayScene, GpuRaycastOptions, MeshRayOperations, RaycastOptions, RayFeatureCounts } from './types';
import { prepareRayScene, prepareRays, decode } from './scene';

/** Prepare a CPU-built BVH once and reuse it for parallel GPU ray queries. */
export class ComputeRaycast {
    async prepare<S extends RaySceneInput>(input: S): Promise<PreparedRayScene<S>>;
    async prepare(input: RaySceneInput): Promise<PreparedRayScene> {
        const tree = prepareRayScene(input);
        const gpu = await GpuWorkspace[internal]();
        let nodes: GpuMatrix, triangles: GpuMatrix;
        try {
            nodes = await gpu.upload(tree.nodes, 8);
            triangles = await gpu.upload(tree.words, 12);
        } catch (error) {
            gpu[internal]().close();
            throw error;
        }
        let queue = Promise.resolve(),
            closed = false;
        function submit<T>(fn: () => Promise<T>) {
            if (closed) return Promise.reject<T>(new Error('Ray scene disposed.'));
            const next = queue.then(fn);
            queue = next.then(
                () => {},
                () => {},
            );
            return next;
        }
        async function execute<T>(
            options: GpuRaycastOptions,
            consume: (out: GpuMatrix, rays: ReturnType<typeof prepareRays>) => Promise<T>,
            destination?: GpuWorkspace,
        ) {
            options.signal?.throwIfAborted();
            const rays = prepareRays(options, tree.origin, tree.features.length > 0);
            const { mask: valid } = rays;
            const { query, signal, wgslBody } = options;
            const queryType = query.type;
            return submit(async () => {
                const temps: GpuMatrix[] = [];
                const borrowed: Array<() => void> = [];
                function borrow(matrix: GpuMatrix) {
                    if (!destination) throw new Error('GPU inputs require runGpu or scatter.');
                    const { alias, detach } = gpu[internal]().borrow(destination, matrix);
                    borrowed.push(detach);
                    return alias;
                }
                try {
                    const origins = rays.xyz instanceof Float32Array ? await gpu.upload(rays.xyz, 3) : borrow(rays.xyz);
                    if (rays.xyz instanceof Float32Array) temps.push(origins);
                    const vectors = await gpu.upload(rays.vectors, 3);
                    temps.push(vectors);
                    const params = await gpu.upload(rays.params);
                    temps.push(params);
                    const inputs = [nodes, triangles, origins, vectors, params];
                    if (valid instanceof Uint32Array) {
                        const mask = await gpu.upload(valid);
                        inputs.push(mask);
                        temps.push(mask);
                    } else if (valid) inputs.push(borrow(valid));
                    const shader =
                        `const ANY_HIT=${queryType === 'any'};const MULTI=${queryType === 'all'};\n` +
                        bvhLayout +
                        traversal
                            .replace(
                                '/* MESH FIELDS */',
                                tree.features.length ? '' : 'ownerIndex:u32, triangleIndex:u32, partIndex:u32,',
                            )
                            .replace('/* ORIGIN PARAM */', rays.collection ? '' : 'originIndex:u32,')
                            .replace(/\/\* ORIGIN ARG \*\//g, rays.collection ? '' : 'oi,')
                            .replace('/* MESH VALUES */', tree.features.length ? '' : ',t.owner,t.original,t.part')
                            .replace(
                                '/* MASK */',
                                valid ? '@group(0) @binding(5) var<storage,read> valid:array<u32>;' : '',
                            )
                            .replace('/* SKIP */', valid ? 'if(valid[oi]==0u){return;}' : '')
                            .replace('/* OUTPUT */', valid ? '6' : '5')
                            .replace('/* CUSTOM */', () => wgslBody ?? 'return select(0.0,1.0,hit.found);');
                    const out = await gpu.dispatch({
                        inputs,
                        rows: rays.rows,
                        cols: rays.cols,
                        kind: 'u32',
                        shader,
                        workgroups: Math.min(65535, Math.ceil(rays.rows / 64)),
                    });
                    temps.push(out);
                    signal?.throwIfAborted();
                    if (destination) {
                        gpu[internal]().transfer(out, destination);
                        temps.pop();
                    }
                    return await consume(out, rays);
                } finally {
                    for (const detach of borrowed) detach();
                    for (const m of temps) gpu.release(m);
                }
            });
        }

        async function scatter(
            destination: GpuWorkspace,
            options: GpuRaycastOptions,
            { inputs, outputs, body }: Parameters<MeshRayOperations['scatter']>[2],
        ) {
            const sampleCount = options.sampling.type === 'directions' ? options.sampling.directions.length : 1;
            const hits = await execute(options, async (out) => out, destination);
            const data = 'x' + inputs.length;
            try {
                await destination.scatter({
                    inputs: [...inputs, hits],
                    outputs,
                    rows: hits.rows,
                    body: `
                        let originIndex=row/${sampleCount}u;
                        let directionIndex=row%${sampleCount}u;
                        let base=row*${hits.cols}u;
                        let hitCount=${data}[base];
                        let truncated=${data}[base+1u]!=0u;
                        for(var rank=0u;rank<hitCount;rank++){
                            let slot=base+2u+rank*4u;
                            let ownerIndex=${data}[slot];
                            let hitDistance=bitcast<f32>(${data}[slot+2u]);
                            let hitValue=bitcast<f32>(${data}[slot+3u]);
                            ${body}
                        }`,
                });
            } finally {
                destination.release(hits);
            }
        }
        const run = ((options: RaycastOptions) =>
            execute(options as GpuRaycastOptions, async (out, rays) => {
                const data = (await gpu.read(out)) as Uint32Array;
                options.signal?.throwIfAborted();
                return decode(data, rays, tree);
            })) as PreparedRayScene['run'];
        async function dispose() {
            closed = true;
            await queue;
            gpu[internal]().close();
        }
        if (tree.features.length)
            return {
                run,
                dispose,
                async createFeatureCounts(destination) {
                    const size = tree.features.length;
                    const counters = await destination.zeros(size + 3, 1, 'u32');
                    let capacity = 0;
                    async function accumulate(
                        options: GpuRaycastOptions,
                        kernel?: Parameters<RayFeatureCounts['addWeighted']>[1],
                    ) {
                        const { sampling, origins, query } = options;
                        const samples = sampling.type === 'directions' ? sampling.directions.length : 1;
                        const points =
                            origins instanceof Float32Array
                                ? origins.length / 3
                                : 'features' in origins
                                  ? origins.features.length
                                  : origins.rows;
                        const limit = samples * points * (query.type === 'all' ? query.maxHits : 1);
                        const max = kernel?.maxPerHit ?? 1;
                        if (!Number.isSafeInteger(max) || max < 1 || capacity + limit * max > 0xffffffff)
                            throw new Error('Ray feature counts could exceed u32.');
                        capacity += limit * max;
                        const outputs = kernel?.outputs ?? [];
                        const counts = 'out' + outputs.length;
                        await scatter(destination, options, {
                            inputs: kernel?.inputs ?? [],
                            outputs: [...outputs, counters],
                            body: `if (truncated) { atomicStore(&${counts}[${size + 1}u], 1u); }
                            if (rank == 0u) { atomicAdd(&${counts}[${size}u], 1u); }
                            var contribution = ${kernel ? 0 : 1}u;
                            ${kernel?.body ?? ''}
                            if (contribution > ${max}u) { atomicStore(&${counts}[${size + 2}u], 1u); }
                            else { atomicAdd(&${counts}[ownerIndex], contribution); }`,
                        });
                    }
                    return {
                        add: options => accumulate(options),
                        addWeighted(options, kernel) {
                            if ('features' in options.origins) throw new Error('Weighted counting requires numerical origins.');
                            return accumulate(options, kernel);
                        },
                        async read() {
                            const values = await destination.read(counters);
                            if (values[size + 2]) throw new Error('Ray contribution exceeds maxPerHit.');
                            return {
                                features: Array.from(tree.reportOrder, owner => ({
                                    ...tree.features[owner],
                                    value: values[owner],
                                })),
                                blockedCount: values[size],
                                truncated: Boolean(values[size + 1]),
                            };
                        },
                    };
                },
            };
        return {
            run,
            dispose,
            runGpu: (destination, options) => execute(options, async (out) => out, destination),
            scatter,
        };
    }
}
