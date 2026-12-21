import { AutkComputeEngine, ComputeRaycast, GpuWorkspace } from '../../../src';
import type { FeatureCollection, Point } from 'geojson';

function check(condition: unknown, message: string) {
    if (!condition) throw new Error(message);
}
export async function runWebGpuCases() {
    const engine = new ComputeRaycast();
    // A stack of 32 planes in reverse distance order. Two triangles per owner.
    const positions = new Float32Array(32 * 9);
    for (let i = 0; i < 32; i++) {
        const z = 32 - i;
        positions.set([-1, -1, z, 1, -1, z, 0, 1, z], i * 9);
    }
    const mesh = { positions, featureIndices: Uint32Array.from({ length: 32 }, (_, i) => Math.floor(i / 2)) };
    const scene = await engine.prepare({ mesh });
    const origins = new Float32Array([0, 0, 0, 2, 0, 0]);
    const sampling = { type: 'direction', direction: [0, 0, 2] } as const;
    const request = { origins, sampling, query: { type: 'closest' } as const };
    try {
        const result = await scene.run({
            ...request,
            wgslBody: 'if(!hit.found){return -1.0;} return hit.normal.z+hit.distance;',
        });
        check(
            result.hit(0)?.triangleIndex === 31 && result.hit(0)?.featureIndex === 15 && result.hit(0)?.distance === 1,
            'nearest triangle',
        );
        check(result.values[0] === 2 && result.values[1] === -1 && !result.hit(1), 'custom WGSL hit and miss');
        const many = await scene.run({ ...request, query: { type: 'all', maxHits: 4, distinctBy: 'feature' } });
        check(
            many.counts[0] === 4 && many.truncated[0] === 1 && many.hit(0, 3)?.distance === 7,
            'bounded distinct hits',
        );
        const once = await new AutkComputeEngine().raycastPipeline({
            mesh,
            ...request,
            query: { type: 'all', maxHits: 4, distinctBy: 'feature' },
            wgslBody: 'return hit.distance * 2.0;',
        });
        check(
            once.counts.join() === many.counts.join() &&
                once.truncated.join() === many.truncated.join() &&
                once.hit(0, 3)?.distance === many.hit(0, 3)?.distance &&
                once.hit(0, 3)?.value === 14 &&
                !once.hit(1),
            'one-shot hits remain readable after automatic disposal',
        );
        const target = await scene.run({ ...request, sampling: { type: 'target', target: [0, 0, 0.5] } });
        check(!target.counts[0], 'target distance');
        const any = await scene.run({
            origins,
            query: { type: 'any' },
            sampling: {
                type: 'directions',
                directions: [
                    [0, 0, 1],
                    [0, 0, -1],
                    [1, 0, 0],
                ],
            },
        });
        check(any.blockedCounts.join() === '1,0', 'counts and parallel slabs');
        await GpuWorkspace.run(async (gpu) => {
            const hits = await scene.runGpu(gpu, request);
            const values = await gpu.map({
                inputs: [hits],
                rows: 2,
                cols: 1,
                body: 'return bitcast<f32>(x0[row*6u+4u]);',
            });
            check((await gpu.read(values)).join() === '1,0', 'GPU composition');
        });
    } finally {
        await scene.dispose();
    }
    const points: FeatureCollection<Point> = {
        type: 'FeatureCollection',
        features: [{ type: 'Feature', geometry: { type: 'Point', coordinates: [100, 200, 20] }, properties: {} }],
    };
    const city = await engine.prepare({
        coordinateOrigin: [100, 200],
        layers: [
            {
                id: 'city',
                type: 'buildings',
                collection: {
                    type: 'FeatureCollection',
                    features: [
                        {
                            type: 'Feature',
                            autkId: 876,
                            properties: { height: 8 },
                            geometry: {
                                type: 'Polygon',
                                coordinates: [
                                    [
                                        [99, 199],
                                        [101, 199],
                                        [101, 201],
                                        [99, 201],
                                        [99, 199],
                                    ],
                                ],
                            },
                        },
                    ],
                },
            },
        ],
    });
    try {
        const r = await city.run({ ...request, origins: points, sampling: { type: 'target', target: [100, 200, 0] } });
        check(
            r.collection?.features[0].properties?.compute.raycast.autkId === 876 &&
                r.collection.features[0].autkId === points.features[0].autkId &&
                !points.features[0].properties?.compute,
            'observer and blocker identities',
        );
        check(
            r.hit(0)?.autkId === 876 && r.hit(0)?.layerId === 'city' && r.hit(0)?.position[2] === 8,
            'building identity and target',
        );
    } finally {
        await city.dispose();
    }
    return { passed: true };
}
