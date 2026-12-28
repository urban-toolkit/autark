import type { Feature, Position } from 'geojson';
import { TriangulatorBuildings } from '@urban-toolkit/autk-core';
import { ComputeGpgpu, ComputeRaycast, ComputeRender, GpuWorkspace } from '../src/index';
import type { DirectionalOptions, RaycastOptions, Vector3 } from '../src/index';

const passed: string[] = [];
function expectSame(name: string, actual: unknown, expected: unknown) {
    if (JSON.stringify(actual) !== JSON.stringify(expected)) {
        throw new Error(`${name}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
    }
    passed.push(name);
}
async function expectRefusal(name: string, work: Promise<unknown>, reason: RegExp) {
    const error = await work.then(() => undefined, (refusal: Error) => refusal);
    if (!error || !reason.test(`${error.name}: ${error.message}`)) throw new Error(`${name}: expected ${reason}, got ${error}`);
    passed.push(name);
}
const square = (x0: number, y0: number, x1: number, y1: number): Position[] => [[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]];

/** Main's GPU cases of directional scenes, byte masks and rays, as far as they use a bare mesh. */
async function runMainCases() {
    const roof = (x0: number, y0: number, x1: number, y1: number, z: number) => [x0, y0, z, x1, y0, z, x1, y1, z, x0, y0, z, x1, y1, z, x0, y1, z];
    const interval = { type: 'directional-interval', start: [0, 0, 1], end: [0.25, 0, 1], samples: 9 } as const;
    const up = { type: 'directions', directions: [[0, 0, 1]] } as const;
    const scene = await new ComputeRender().prepare({
        mesh: { positions: new Float32Array([-2, -2, 2, 2, -2, 2, 2, 2, 2, -2, 2, 2]), indices: new Uint32Array([0, 1, 2, 0, 2, 3]) },
        receivers: new Float32Array([0, 0, 0, 5, 5, 0, -5, -5, 0]),
    });
    try {
        const run = await scene.run({ sampling: interval, maxSlicesPerBatch: 2 });
        expectSame('directional-batches', [run.batchCount, ...run.count, ...run.longestRun], [5, 9, 0, 0, 9, 0, 0]);
        await expectRefusal('directional-abort', scene.run({ sampling: interval, signal: AbortSignal.abort() }), /AbortError/);
        expectSame('one-direction', [...(await scene.run({ sampling: up })).blocked!], [1, 0, 0]);
        const { masks } = await scene.run({ sampling: { ...interval, samples: 35 }, maxSlicesPerBatch: 4, output: 'masks' });
        expectSame('masks-over-batches-and-words', masks!.map(mask => [...mask]), Array.from({ length: 35 }, () => [1, 0, 0]));
        // Count, prefix, longest and suffix.
        expectSame('runs-kept-on-the-gpu', [...await GpuWorkspace.run(async gpu => gpu.read(await scene.runGpu(gpu, { sampling: interval })))],
            [9, 9, 9, 9, 0, 0, 0, 0, 0, 0, 0, 0]);
    } finally {
        await scene.dispose();
    }
    await expectRefusal('directional-disposed', scene.run({ sampling: interval }), /disposed/);

    // Four points at z = 6: over a roof at 4, under one at 8, in the open, and in the open but facing down.
    const faces = await new ComputeRender().prepare({
        mesh: { positions: new Float32Array([...roof(0, 0, 4, 4, 4), ...roof(10, 0, 14, 4, 8)]) },
        receivers: new Float32Array([2, 2, 6, 12, 2, 6, 7, 2, 6, 8, 2, 6]), normals: new Float32Array([0, 0, 2, 0, 0, 2, 0, 0, 2, 0, 0, -2]),
    });
    try {
        await expectRefusal('directional-resolution', faces.run({ sampling: up, resolution: 0 }), /resolution/);
        expectSame('directional-normals', [...(await faces.run({ sampling: up, resolution: 128 })).blocked!], [0, 1, 0, 1]);
    } finally {
        await faces.dispose();
    }

    // The sequence repeats masks across a word boundary, and -1 breaks a run.
    const slices = Array.from({ length: 34 }, (_, i) => Uint8Array.of(i === 31 || i === 32 ? 255 : 0, i === 0 ? 1 : 0, 1, 0));
    const { count, longestRun } = await new ComputeGpgpu().reduceRuns(slices, [31, 32, -1, 32, 31, 31, 0, 33]);
    expectSame('mask-packing-and-breaks', [...count, ...longestRun], [5, 1, 7, 0, 3, 1, 5, 0]);

    // A stack of 32 planes in reverse distance order. Two triangles per owner.
    const rays = await new ComputeRaycast().prepare({ mesh: {
        positions: Float32Array.from(Array.from({ length: 32 }, (_, i) => [-1, -1, 32 - i, 1, -1, 32 - i, 0, 1, 32 - i]).flat()),
        ownerIndices: Uint32Array.from({ length: 32 }, (_, i) => Math.floor(i / 2)),
    } });
    try {
        const request: RaycastOptions = { origins: new Float32Array([0, 0, 0, 2, 0, 0]), sampling: { type: 'direction', direction: [0, 0, 2] }, query: { type: 'closest' } };
        const closest = await rays.run(request);
        expectSame('nearest-triangle', [closest.hit(0), closest.hit(1) ?? 'none'], [{ ownerIndex: 15, partIndex: 0, triangleIndex: 31, distance: 1 }, 'none']);
        const many = await rays.run({ ...request, query: { type: 'all', maxHits: 4, distinctBy: 'feature' } });
        expectSame('bounded-distinct-hits', [many.counts[0], many.truncated[0], many.hit(0, 3)!.distance], [4, 1, 7]);
        const any = await rays.run({ ...request, query: { type: 'any' }, sampling: { type: 'directions', directions: [[0, 0, 1], [0, 0, -1], [1, 0, 0]] } });
        expectSame('counts-and-parallel-slabs', [...any.blockedCounts], [1, 0]);
    } finally {
        await rays.dispose();
    }
    await expectRefusal('rays-disposed', rays.run({ origins: new Float32Array(3), sampling: up, query: { type: 'any' } }), /disposed/);
}

/**
 * Four hours of one afternoon on a made-up city, as main's shadows page recorded them on an Apple M1: a picture of
 * 4,096 x 4,096 for each of 16 directions, 2 m cells, and a point in the middle of each triangle of a wall or a roof.
 * An RTX 3070, an RTX 4080, an H100 and an RTX PRO 6000 give the same to the last answer, so nothing less is asked for.
 */
async function runRecordedCase() {
    const directions: Vector3[] = [
        [-0.035084, -0.297971, 0.95393], [-0.09496, -0.295745, 0.950535], [-0.154444, -0.290965, 0.944186], [-0.213282, -0.28365, 0.934908],
        [-0.271223, -0.273832, 0.922743], [-0.328017, -0.261553, 0.907742], [-0.383422, -0.246866, 0.889969], [-0.437202, -0.229833, 0.869501],
        [-0.489124, -0.210527, 0.846425], [-0.538969, -0.189032, 0.820841], [-0.586521, -0.165439, 0.792858], [-0.631577, -0.139849, 0.762596],
        [-0.673945, -0.112371, 0.730186], [-0.713443, -0.083124, 0.695766], [-0.749902, -0.052232, 0.659484], [-0.783166, -0.019828, 0.621496],
    ];
    const building = (...parts: { rings: Position[][]; base?: number; top: number }[]): Feature => ({
        type: 'Feature', properties: { parts: parts.map(({ base = 0, top }, geometryIndex) => ({ geometryIndex, min_height: base, height: top })) },
        geometry: { type: 'GeometryCollection', geometries: parts.map(({ rings }) => ({ type: 'Polygon', coordinates: rings })) },
    });
    const [meshes, components] = TriangulatorBuildings.buildMesh({ type: 'FeatureCollection', features: [
        building({ rings: [square(100, 60, 120, 80)], top: 100 }),
        building({ rings: [square(120, 60, 140, 75)], top: 10 }), // touches the first
        building({ rings: [square(40, 100, 80, 130)], top: 20 }, { rings: [square(45, 105, 60, 120)], base: 20, top: 60 }), // stands on its own podium
        building({ rings: [square(150, 110, 200, 122)], base: 30, top: 40 }), // held up over open ground
        building({ rings: [square(100, 150, 140, 190), square(110, 160, 130, 180).reverse()], top: 25 }), // around a court
        building({ rings: [[[180.425, 159.755], [202.075, 172.255], [194.575, 185.245], [172.925, 172.745], [180.425, 159.755]]], top: 45 }),
    ] }, [0, 0]);
    const positions = Float32Array.from(meshes.flatMap(({ position, indices }) => [...indices!].flatMap(i => [...position.subarray(i * 3, i * 3 + 3)])));
    const ownerIndices = Uint32Array.from(components.flatMap(({ nTriangles }, owner) => Array<number>(nTriangles).fill(owner)));

    // The ground first, row by row from the south, then the walls and the roofs: one table of points, since a picture is fitted to all of them.
    const cells = Array.from({ length: 120 * 120 }, (_, i) => [2 * (i % 120) + 1, 2 * Math.floor(i / 120) + 1, 0]);
    const points = [...cells], normals = cells.map(() => [0, 0, 1]), surfaces: { owner: number; area: number }[] = [];
    ownerIndices.forEach((owner, t) => {
        const [a, b, c] = [0, 3, 6].map(v => [...positions.subarray(9 * t + v, 9 * t + v + 3)]);
        const [u, v] = [b, c].map(p => p.map((x, i) => x - a[i]));
        const normal = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
        points.push(a.map((x, i) => (x + b[i] + c[i]) / 3));
        normals.push(normal);
        surfaces.push({ owner, area: Math.hypot(...normal) / 2 });
    });
    const scene = await new ComputeRender().prepare({ mesh: { positions }, receivers: Float32Array.from(points.flat()), normals: Float32Array.from(normals.flat()) });
    try {
        const request: DirectionalOptions = { sampling: { type: 'directions', directions }, resolution: 4096, biasMeters: 1, output: 'masks' };
        const { masks } = await scene.run(request);
        const { count, longestRun } = await new ComputeGpgpu().reduceRuns(masks!, directions.map((_, i) => i));
        // Every fourth cell, north at the top: in how many of the 16 directions it is in shade.
        expectSame('recorded-ground', Array.from({ length: 30 }, (_, row) => Array.from({ length: 30 }, (_, col) => count[(118 - 4 * row) * 120 + 4 * col + 2].toString(17)).join('')), [
            ...Array<string>(5).fill('0'.repeat(30)),
            '000000000000166665100000211000', '000000000000gggggfb63014678642', '000000000000gggggfb6304ggeb865', '000000000000ggc7gfb631ggg97543',
            '000000000000gggggfb630gg643321', '000000000000gggggfa63000000000', '000000000000000000000000000000', '000000000000000000000000000000',
            '000007bddd95000000036777752000', '00000gggggc8631000047beefda752', '00000gggggc7653210000257777653', '00000gggggc7235442100000000000',
            '00000ggggg42124455533210000000', '000000000000036777755443210000', '00000000000017abb9987765432210', '000000000000ggggge987655443321',
            '000000000000gggggf654433322221', '000000000000gggggb210000000000',
            ...Array<string>(7).fill('0'.repeat(30)),
        ]);
        const total = (values: Uint32Array) => values.subarray(0, cells.length).reduce((sum, value) => sum + value, 0);
        expectSame('recorded-ground-in-all', [total(count), total(longestRun)], [32453, 32344]);
        const minutes = components.map(() => ({ sum: 0, area: 0 }));
        surfaces.forEach(({ owner, area }, i) => {
            minutes[owner].sum += 15 * count[cells.length + i] * area;
            minutes[owner].area += area;
        });
        expectSame('recorded-buildings', minutes.map(({ sum, area }) => (sum / area).toFixed(3)), ['116.071', '165.000', '134.672', '120.000', '106.771', '108.679']);

        // The answers stay on the device, a bit each behind the four columns of runs, and a kernel gives each step its minutes.
        const added = await GpuWorkspace.run(async gpu => {
            const answers = await scene.runGpu(gpu, request), out = await gpu.zeros(points.length, 2, 'u32');
            await gpu.scatter({
                inputs: [answers, await gpu.upload(new Float32Array(directions.length).fill(15))], outputs: [out], rows: points.length,
                body: `var total=0.0; var longest=0.0; var run=0.0;
                    for (var i=0u; i<${directions.length}u; i++) {
                        if ((x0[row*${answers.cols}u+4u+i/32u] & (1u<<(i%32u))) != 0u) { total+=x1[i]; run+=x1[i]; longest=max(longest,run); } else { run=0.0; }
                    }
                    atomicStore(&out0[row*2u], bitcast<u32>(total)); atomicStore(&out0[row*2u+1u], bitcast<u32>(longest));`,
            });
            return new Float32Array((await gpu.read(out)).buffer);
        });
        expectSame('recorded-minutes-added-up-on-the-gpu', points.filter((_, i) => added[2 * i] !== 15 * count[i] || added[2 * i + 1] !== 15 * longestRun[i]), []);
    } finally {
        await scene.dispose();
    }

    // Who shades 60 x 54 m between the buildings, every half hour: the first and the third, on 502 and 494 of 996 blocked rays.
    const rays = await new ComputeRaycast().prepare({ mesh: { positions, ownerIndices } });
    try {
        for (const query of [{ type: 'all', maxHits: 8, distinctBy: 'feature' }, { type: 'closest' }] as const) {
            const hits = await rays.run({
                query, minDistance: 1e-7, origins: Float32Array.from(cells.filter(([x, y]) => x > 90 && x < 150 && y > 90 && y < 144).flat()),
                sampling: { type: 'directions', directions: [
                    [-0.065055, -0.297179, 0.952603], [-0.18396, -0.287622, 0.939911], [-0.299778, -0.267997, 0.915593], [-0.41053, -0.238638, 0.880067],
                    [-0.51432, -0.200048, 0.83394], [-0.609373, -0.152887, 0.778004], [-0.694063, -0.097961, 0.713218], [-0.766943, -0.03621, 0.640693],
                ] },
            });
            const credit = components.map(() => 0);
            hits.counts.forEach((found, row) => { for (let rank = 0; rank < found; rank++) credit[hits.hit(row, rank)!.ownerIndex]++; });
            expectSame(`recorded-casters-${query.type}`, [hits.counts.length, hits.counts.filter(Boolean).length, Math.max(...hits.truncated), ...credit], [810 * 8, 996, 0, 502, 0, 494, 0, 0, 0]);
        }
    } finally {
        await rays.dispose();
    }
}

/** Real GPU checks of directional pictures, ordered runs and rays; pass this module to run-webgpu.mjs. */
export async function runWebGpuCases() {
    passed.length = 0;
    await runMainCases();
    await runRecordedCase();
    return { passed };
}
