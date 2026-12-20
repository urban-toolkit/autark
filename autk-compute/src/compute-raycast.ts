import { ensureAutkIds, type AutkId } from '@urban-toolkit/autk-core';
import type { FeatureCollection, Point } from 'geojson';
import { buildBvh, type RayFeature, type RaySceneInput } from './raycast/bvh';
import { GpuWorkspace, internal, type GpuMatrix } from './runtime/workspace';
import type { Vector3 } from './render/projection';
import traversal from './shaders/raycast.wgsl?raw';

export interface RaycastOptions {
    /** Packed local XYZ triples or Point features in scene coordinates. */
    origins: Float32Array | FeatureCollection<Point>;
    sampling:
        | { type: 'direction'; direction: Vector3 }
        | { type: 'directions'; directions: readonly Vector3[] }
        | { type: 'target'; target: Vector3 };
    query: { type: 'any' | 'closest' } | { type: 'all'; maxHits: number; distinctBy?: 'feature' | 'triangle' };
    minDistance?: number;
    maxDistance?: number;
    /** Returns a scalar per hit or miss. Receives hit, direction, originIndex and directionIndex. */
    wgslBody?: string;
    signal?: AbortSignal;
}
export interface RayHit {
    layerId?: string;
    autkId?: AutkId;
    featureIndex: number;
    triangleIndex: number;
    partIndex: number;
    distance: number;
    position: Vector3;
    normal: Vector3;
    value: number;
}
export interface RaycastResult {
    /** Enriched origin features when the caller supplied a Point collection. */
    collection?: FeatureCollection<Point>;
    /** One row per origin and direction, in origin-major order. */
    counts: Uint32Array;
    truncated: Uint8Array;
    /** Number of blocked directions per origin. */
    blockedCounts: Uint32Array;
    /** Custom scalar for the first hit or miss. Defaults to 1 or 0. */
    values: Float32Array;
    hit(row: number, rank?: number): RayHit | undefined;
}
export interface PreparedRayScene {
    run(options: RaycastOptions): Promise<RaycastResult>;
    /** Device-side result rows. The destination workspace owns the returned matrix. */
    runGpu(gpu: GpuWorkspace, options: RaycastOptions): Promise<GpuMatrix>;
    /** Run a WGSL body for each retained hit. No hit data leaves the GPU. */
    scatter(
        gpu: GpuWorkspace,
        options: RaycastOptions,
        kernel: {
            inputs: readonly GpuMatrix[];
            outputs: readonly GpuMatrix[];
            body: string;
        },
    ): Promise<void>;
    dispose(): Promise<void>;
}

function prepareRays(options: RaycastOptions, origin: number[]) {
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
    if (!['direction', 'directions', 'target'].includes(sampling.type)) throw new Error('Unsupported ray sampling.');
    const toTarget = sampling.type === 'target';
    const xyz = origins instanceof Float32Array ? origins.slice() : new Float32Array(origins.features.length * 3);
    if (!(origins instanceof Float32Array)) {
        ensureAutkIds(origins);
        origins.features.forEach(({ geometry: g }, i) => {
            if (g?.type !== 'Point' || g.coordinates.length !== 3 || !g.coordinates.every(Number.isFinite))
                throw new Error('Expected XYZ Point origins.');
            xyz.set([g.coordinates[0] - origin[0], g.coordinates[1] - origin[1], g.coordinates[2]], 3 * i);
        });
    }
    if (!xyz.length || xyz.length % 3 || !xyz.every(Number.isFinite)) throw new Error('Expected finite XYZ origins.');
    const samples =
        sampling.type === 'directions' ? sampling.directions : [toTarget ? sampling.target : sampling.direction];
    if (!samples.length) throw new Error('Expected at least one ray direction.');
    const vectors = new Float32Array(samples.length * 3);
    samples.forEach((d, i) => {
        if (d.length !== 3 || !d.every(Number.isFinite)) throw new Error('Expected finite ray direction or target.');
        if (toTarget) vectors.set([d[0] - origin[0], d[1] - origin[1], d[2]], i * 3);
        else {
            const length = Math.hypot(...d);
            if (!length || !Number.isFinite(length)) throw new Error('Expected nonzero direction.');
            vectors.set(
                d.map((x) => x / length),
                3 * i,
            );
        }
    });
    if (!vectors.every(Number.isFinite)) throw new Error('Ray target exceeds f32 range.');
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
        +toTarget,
        +(query.type === 'all' && query.distinctBy === 'feature'),
    ]);
    new Float32Array(params.buffer).set([minDistance, maxDistance], 4);
    const collection = origins instanceof Float32Array ? undefined : { ...origins, features: [...origins.features] };
    return { xyz, vectors, params, rows, cols, toTarget, collection };
}

function decode(
    data: Uint32Array,
    rays: ReturnType<typeof prepareRays>,
    geometry: ReturnType<typeof buildBvh>,
): RaycastResult {
    const { rows, cols, xyz, vectors, toTarget } = rays;
    const { origin, features, words, triangles } = geometry;
    const floats = new Float32Array(data.buffer, data.byteOffset, data.length);
    const counts = new Uint32Array(rows),
        truncated = new Uint8Array(rows),
        values = new Float32Array(rows);
    const blockedCounts = new Uint32Array(xyz.length / 3);
    const samples = vectors.length / 3;
    for (let i = 0; i < rows; i++) {
        counts[i] = data[i * cols];
        truncated[i] = data[i * cols + 1];
        values[i] = floats[i * cols + 5];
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
        const owner = data[p],
            distance = floats[p + 2];
        const metadata: RayFeature | undefined = features[owner];
        const a = Math.floor(row / samples) * 3,
            b = (row % samples) * 3;
        const d = [0, 1, 2].map((i) => vectors[b + i] - (toTarget ? xyz[a + i] : 0));
        const unit = Math.hypot(...d);
        const u = [0, 1, 2].map((i) => triangles[t + 4 + i] - triangles[t + i]);
        const v = [0, 1, 2].map((i) => triangles[t + 8 + i] - triangles[t + i]);
        const normal = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
        const length = Math.hypot(...normal);
        return {
            ...metadata,
            featureIndex: metadata?.featureIndex ?? owner,
            partIndex: words[t + 11],
            triangleIndex: words[t + 7],
            distance,
            value: floats[p + 3],
            normal: normal.map((v) => v / length) as [number, number, number],
            position: d.map((v, i) => (origin[i] ?? 0) + xyz[a + i] + (v * distance) / unit) as [
                number,
                number,
                number,
            ],
        };
    }
    // Preserve the observer's session identity. The nested autkId identifies
    // the blocker, which can belong to a different layer.
    const collection = rays.collection;
    if (collection) {
        collection.features = collection.features.map((feature, i) => {
            const raycast =
                samples === 1
                    ? {
                          ...hit(i),
                          hit: counts[i] > 0,
                          count: counts[i],
                          truncated: Boolean(truncated[i]),
                          value: values[i],
                      }
                    : { blockedCount: blockedCounts[i], sampleCount: samples };
            const compute = { ...feature.properties?.compute, raycast };
            return { ...feature, properties: { ...feature.properties, compute } };
        });
    }
    return { counts, truncated, values, blockedCounts, hit, collection };
}

/** Prepare a CPU-built BVH once and reuse it for parallel GPU ray queries. */
export class ComputeRaycast {
    async prepare(input: RaySceneInput): Promise<PreparedRayScene> {
        const tree = buildBvh(input);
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
            options: RaycastOptions,
            consume: (out: GpuMatrix, rays: ReturnType<typeof prepareRays>) => Promise<T>,
            destination?: GpuWorkspace,
        ) {
            options.signal?.throwIfAborted();
            const rays = prepareRays(options, tree.origin);
            const temps: GpuMatrix[] = [];
            try {
                temps.push(await gpu.upload(rays.xyz, 3));
                temps.push(await gpu.upload(rays.vectors, 3));
                temps.push(await gpu.upload(rays.params));
                const shader =
                    `const ANY_HIT=${options.query.type === 'any'};const MULTI=${options.query.type === 'all'};\n` +
                    traversal.replace('/* CUSTOM */', () => options.wgslBody ?? 'return select(0.0,1.0,hit.found);');
                const out = await gpu.dispatch({
                    inputs: [nodes, triangles, ...temps],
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
                for (const m of temps) gpu.release(m);
            }
        }
        return {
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
                            let featureIndex=${data}[slot];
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
