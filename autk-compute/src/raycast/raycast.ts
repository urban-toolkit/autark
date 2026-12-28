import bvhLayout from '../shaders/bvh.wgsl?raw';
import traversal from '../shaders/raycast.wgsl?raw';
import { GpuWorkspace, internal, type GpuMatrix } from '../runtime/workspace';
import type { Vector3 } from '../render/projection';
import { buildTriangleBvh } from './bvh';
import { itemLimit } from './layout';
import { packTriangles, type TriangleMesh } from './triangles';

// Main's pipelines/raycast (raycast.ts, scene.ts, types.ts), with a triangle mesh and numbered origins only, as its
// layers and its Point features stand on identities that this version of autk-core does not have. Main's names,
// results and shaders. A mesh names each triangle's owner by a number of the caller's (`ownerIndices`).

export type RaySceneInput = { mesh: TriangleMesh };
export interface RaycastOptions {
    /** Packed local XYZ triples. */
    origins: Float32Array;
    sampling:
        | { type: 'direction'; direction: Vector3 }
        | { type: 'directions'; directions: readonly Vector3[] };
    /** All hits default to one per triangle in raw meshes. */
    query: { type: 'any' | 'closest' } | { type: 'all'; maxHits: number; distinctBy?: 'feature' | 'triangle' };
    minDistance?: number;
    maxDistance?: number;
    signal?: AbortSignal;
}
export type RayHit = { ownerIndex: number; triangleIndex: number; partIndex: number; distance: number };
export interface RaycastResult {
    counts: Uint32Array;
    truncated: Uint8Array;
    blockedCounts: Uint32Array;
    /** One row per numerical origin and direction, in origin-major order. */
    hit(row: number, rank?: number): RayHit | undefined;
}
export interface PreparedRayScene {
    run(options: RaycastOptions): Promise<RaycastResult>;
    dispose(): Promise<void>;
}

function prepareRays(options: RaycastOptions) {
    const { sampling, query, origins, minDistance = 1e-6, maxDistance = 3.402823e38 } = options;
    const k = query.type === 'all' ? query.maxHits : 1;
    if (
        !['any', 'closest', 'all'].includes(query.type) ||
        !Number.isSafeInteger(k) ||
        k < 1 ||
        k > 4096 ||
        (query.type === 'all' && query.distinctBy !== undefined && !['feature', 'triangle'].includes(query.distinctBy))
    )
        throw new Error('Expected any, closest or all with 1 to 4096 hits.');
    if (
        !Number.isFinite(minDistance) ||
        minDistance < 0 ||
        !Number.isFinite(Math.fround(maxDistance)) ||
        Math.fround(maxDistance) <= Math.fround(minDistance)
    )
        throw new Error('Invalid ray distance interval.');
    if (!['direction', 'directions'].includes(sampling.type)) throw new Error('Unsupported ray sampling.');
    const xyz = origins.slice();
    if (!xyz.length || xyz.length % 3 || !xyz.every(Number.isFinite)) throw new Error('Expected finite XYZ origins.');
    const samples = sampling.type === 'directions' ? sampling.directions : [sampling.direction];
    if (!samples.length) throw new Error('Expected at least one ray direction.');
    const vectors = new Float32Array(samples.length * 3);
    samples.forEach((d, i) => {
        if (d.length !== 3 || !d.every(Number.isFinite)) throw new Error('Expected finite ray direction or target.');
        const length = Math.hypot(...d);
        if (!length || !Number.isFinite(length)) throw new Error('Expected nonzero direction.');
        vectors.set(
            d.map((x) => x / length),
            3 * i,
        );
    });
    const rows = (xyz.length / 3) * samples.length,
        cols = 2 + 4 * k;
    if (rows * cols > 0xffffffff) throw new Error('Too many ray samples. Split the request.');
    const params = new Uint32Array([
        rows,
        samples.length,
        k,
        cols,
        0,
        0,
        0,
        +(query.type === 'all' && query.distinctBy === 'feature'),
    ]);
    new Float32Array(params.buffer).set([minDistance, maxDistance], 4);
    return { xyz, vectors, params, rows, cols };
}

function decode(
    data: Uint32Array,
    { rows, cols, vectors, xyz }: ReturnType<typeof prepareRays>,
    words: Uint32Array,
): RaycastResult {
    const floats = new Float32Array(data.buffer, data.byteOffset, data.length);
    const counts = new Uint32Array(rows),
        truncated = new Uint8Array(rows),
        blockedCounts = new Uint32Array(xyz.length / 3);
    const samples = vectors.length / 3;
    for (let i = 0; i < rows; i++) {
        counts[i] = data[i * cols];
        truncated[i] = data[i * cols + 1];
        if (counts[i]) blockedCounts[Math.floor(i / samples)]++;
    }
    function hit(row: number, rank = 0): RayHit | undefined {
        if (
            !Number.isInteger(row) ||
            row < 0 ||
            row >= rows ||
            !Number.isInteger(rank) ||
            rank < 0 ||
            rank >= data[row * cols]
        )
            return;
        const p = row * cols + 2 + rank * 4,
            t = data[p + 1] * 12;
        return { ownerIndex: data[p], partIndex: words[t + 11], triangleIndex: words[t + 7], distance: floats[p + 2] };
    }
    return { counts, truncated, blockedCounts, hit };
}

/** Prepare a CPU-built BVH once and reuse it for parallel GPU ray queries. */
export class ComputeRaycast {
    async prepare({ mesh }: RaySceneInput): Promise<PreparedRayScene> {
        const scene = packTriangles([mesh], 'triangle', itemLimit);
        const tree = buildTriangleBvh(scene);
        const gpu = await GpuWorkspace[internal]();
        let nodes: GpuMatrix, triangles: GpuMatrix;
        try {
            nodes = await gpu.upload(tree, 8);
            triangles = await gpu.upload(scene.words, 12);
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
        async function run(options: RaycastOptions) {
            options.signal?.throwIfAborted();
            const rays = prepareRays(options);
            const { query, signal } = options;
            return submit(async () => {
                const temps: GpuMatrix[] = [];
                try {
                    temps.push(await gpu.upload(rays.xyz, 3));
                    temps.push(await gpu.upload(rays.vectors, 3));
                    temps.push(await gpu.upload(rays.params));
                    const shader =
                        `const ANY_HIT=${query.type === 'any'};const MULTI=${query.type === 'all'};\n` +
                        bvhLayout +
                        traversal
                            .replace('/* MESH FIELDS */', 'ownerIndex:u32, triangleIndex:u32, partIndex:u32,')
                            .replace('/* ORIGIN PARAM */', 'originIndex:u32,')
                            .replace(/\/\* ORIGIN ARG \*\//g, 'oi,')
                            .replace('/* MESH VALUES */', ',t.owner,t.original,t.part')
                            .replace('/* MASK */', '')
                            .replace('/* SKIP */', '')
                            .replace('/* OUTPUT */', '5')
                            .replace('/* CUSTOM */', () => 'return select(0.0,1.0,hit.found);');
                    const out = await gpu.dispatch({
                        inputs: [nodes, triangles, ...temps],
                        rows: rays.rows,
                        cols: rays.cols,
                        kind: 'u32',
                        shader,
                        workgroups: Math.min(65535, Math.ceil(rays.rows / 64)),
                    });
                    temps.push(out);
                    signal?.throwIfAborted();
                    const data = (await gpu.read(out)) as Uint32Array;
                    signal?.throwIfAborted();
                    return decode(data, rays, scene.words);
                } finally {
                    for (const m of temps) gpu.release(m);
                }
            });
        }
        async function dispose() {
            closed = true;
            await queue;
            gpu[internal]().close();
        }
        return { run, dispose };
    }
}
