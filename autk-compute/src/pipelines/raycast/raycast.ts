import bvhLayout from '../../workspace/stdlib/spatial/indexing/bvh/shaders/bvh.wgsl?raw';
import type { RaySceneInput } from '../triangle-scene';
import { GpuWorkspace, internal, type GpuMatrix } from '../../workspace/workspace';
import traversal from './shaders/raycast.wgsl?raw';

import type { PreparedRayScene, GpuRaycastOptions } from './types';
import { prepareRayScene, prepareRays, decode } from './scene';

/** Prepare a CPU-built BVH once and reuse it for parallel GPU ray queries. */
export class ComputeRaycast {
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
            const rays = prepareRays(options, tree.origin);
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
                if (options.valid) inputs.push(borrow(options.valid));
                const shader =
                    `const ANY_HIT=${options.query.type === 'any'};const MULTI=${options.query.type === 'all'};\n` +
                    bvhLayout +
                    traversal
                        .replace(
                            '/* MASK */',
                            options.valid ? '@group(0) @binding(5) var<storage,read> valid:array<u32>;' : '',
                        )
                        .replace('/* SKIP */', options.valid ? 'if(valid[oi]==0u){return;}' : '')
                        .replace('/* OUTPUT */', options.valid ? '6' : '5')
                        .replace('/* CUSTOM */', () => options.wgslBody ?? 'return select(0.0,1.0,hit.found);');
                const out = await gpu.dispatch({
                    inputs,
                    rows: rays.rows,
                    cols: rays.cols,
                    kind: 'u32',
                    shader,
                    workgroups: Math.min(65535, Math.ceil(rays.rows / 64)),
                });
                temps.push(out);
                options.signal?.throwIfAborted();
                if (destination) {
                    gpu[internal]().transfer(out, destination);
                    temps.pop();
                }
                return await consume(out, rays);
            } finally {
                for (const detach of borrowed) detach();
                for (const m of temps) gpu.release(m);
            }
        }
        return {
            featureCount: tree.features.length,
            featureValues(values) {
                if (!tree.features.length) throw new Error('Raw meshes have no feature identities.');
                if (values.length !== tree.features.length) throw new RangeError('Expected one value per scene feature.');
                return tree.features.map((feature, slot) => ({ ...feature, value: values[slot] }));
            },
            run: (options) =>
                submit(() =>
                    execute(options, async (out, rays) => {
                        const data = (await gpu.read(out)) as Uint32Array;
                        options.signal?.throwIfAborted();
                        return decode(data, rays, tree);
                    }),
                ),
            runGpu: (destination, options) => submit(() => execute(options, async (out) => out, destination)),
            async scatter(destination, options, { inputs, outputs, body }) {
                const hits = await submit(() => execute(options, async (out) => out, destination));
                const sampleCount = options.sampling.type === 'directions' ? options.sampling.directions.length : 1;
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
            },
            async dispose() {
                closed = true;
                await queue;
                gpu[internal]().close();
            },
        };
    }
}
