import { snapshotFeatures, featureRows } from '../../feature-snapshot';
import type { AutkId } from '@urban-toolkit/autk-core';
import { buildTriangleBvh } from '../../workspace/stdlib/spatial/indexing/bvh/triangles';
import { packTriangleScene, type RayFeature, type RaySceneInput } from '../triangle-scene';
import type { GpuRaycastOptions, RayHit, RaycastResult } from './types';

export function prepareRayScene(input: RaySceneInput) {
    const scene = packTriangleScene(input, 'triangle');
    // Canonical owner slots break distance ties without changing triangle or part IDs.
    // Preserve the submitted layer order separately for reporting feature counts.
    const owners = Uint32Array.from(scene.features, (_, i) => i);
    owners.sort((i, j) => {
        const a = scene.features[i];
        const b = scene.features[j];
        return a.autkId - b.autkId || (a.layerId < b.layerId ? -1 : a.layerId > b.layerId ? 1 : 0);
    });
    const features = Array.from(owners, i => scene.features[i]);
    const reportOrder = new Uint32Array(owners.length);
    owners.forEach((slot, rank) => (reportOrder[slot] = rank));
    if (features.length) {
        for (let i = 3; i < scene.words.length; i += 12) scene.words[i] = reportOrder[scene.words[i]];
    }
    const nodes = buildTriangleBvh(scene);
    return { ...scene, features, nodes, reportOrder };
}

export function prepareRays(options: GpuRaycastOptions, origin: number[], featureScene: boolean) {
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
    const resident = !(origins instanceof Float32Array) && !('features' in origins);
    const xyz = resident
        ? origins
        : origins instanceof Float32Array
          ? origins.slice()
          : new Float32Array(origins.features.length * 3);
    const collection = 'features' in origins ? snapshotFeatures(origins) : undefined;
    if (collection && xyz instanceof Float32Array) {
        collection.features.forEach(({ geometry: g }, i) => {
            if (g?.type !== 'Point' || g.coordinates.length !== 3 || !g.coordinates.every(Number.isFinite))
                throw new Error('Expected XYZ Point origins.');
            xyz.set([g.coordinates[0] - origin[0], g.coordinates[1] - origin[1], g.coordinates[2]], 3 * i);
        });
    }
    if (xyz instanceof Float32Array) {
        if (!xyz.length || xyz.length % 3 || !xyz.every(Number.isFinite))
            throw new Error('Expected finite XYZ origins.');
    } else if (xyz.kind !== 'f32' || xyz.cols !== 3) throw new Error('Expected three-column f32 GPU origins.');
    const originCount = xyz instanceof Float32Array ? xyz.length / 3 : xyz.rows;
    const { valid, validIds } = options;
    if (collection && valid) throw new Error('Use validIds instead of a positional mask for Point features.');
    if (validIds && !collection) throw new Error('Only Point features support validIds.');
    const selection = validIds && collection &&
        Uint32Array.from(collection.features, ({ autkId }) => Number(validIds.has(autkId)));
    if (selection && validIds && selection.reduce((sum, v) => sum + v, 0) !== validIds.size)
        throw new Error('Unknown observer ID in validIds.');
    if (valid && (valid.kind !== 'u32' || valid.cols !== 1 || valid.rows !== originCount))
        throw new Error('Expected a one-column u32 validity mask per origin.');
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
    const rows = originCount * samples.length,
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
        +(query.type === 'all' && (query.distinctBy === 'feature' || (query.distinctBy === undefined && featureScene))),
    ]);
    new Float32Array(params.buffer).set([minDistance, maxDistance], 4);
    return { xyz, vectors, params, rows, cols, toTarget, collection, mask: selection ?? valid };
}

export function decode(
    data: Uint32Array,
    rays: ReturnType<typeof prepareRays>,
    geometry: ReturnType<typeof prepareRayScene>,
): RaycastResult {
    const { rows, cols, vectors, toTarget } = rays;
    if (!(rays.xyz instanceof Float32Array)) throw new Error('CPU decoding requires host origins.');
    const xyz = rays.xyz;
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
            ...(metadata ?? { ownerIndex: owner, partIndex: words[t + 11], triangleIndex: words[t + 7] }),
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
    const observers = collection && featureRows(collection.features);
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
    function sampleRow(observerId: AutkId, direction: number) {
        const observer = observers?.get(observerId);
        if (observer === undefined || !Number.isInteger(direction) || direction < 0 || direction >= samples) return;
        return observer * samples + direction;
    }
    function hitById(observerId: AutkId, { direction = 0, rank = 0 } = {}) {
        const row = sampleRow(observerId, direction);
        return row === undefined ? undefined : hit(row, rank);
    }
    function sampleById(observerId: AutkId, direction = 0) {
        const row = sampleRow(observerId, direction);
        if (row === undefined) return;
        return {
            count: counts[row],
            truncated: Boolean(truncated[row]),
            value: values[row],
            blockedCount: blockedCounts[Math.floor(row / samples)],
            sampleCount: samples,
        };
    }
    return collection ? { hitById, sampleById, collection } : { counts, truncated, values, blockedCounts, hit };
}
