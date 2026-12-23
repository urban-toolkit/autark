import { test } from 'vitest';
import { gpuCase } from '../../../../../../../test/fixtures/webgpu';
import '../../../../../fixtures/gpu-errors';
import { AutkComputeEngine, ComputeRaycast, ComputeRender, GpuWorkspace, type DirectionalOptions } from '../../../../../../src';

function check(condition: boolean, label: string) {
    if (!condition) throw new Error(label);
}

async function rejects(action: () => Promise<unknown>, message: RegExp) {
    try {
        await action();
    } catch (error) {
        if (message.test(String(error))) return;
        throw error;
    }
    throw new Error('Expected rejection matching ' + message);
}

async function runWebGpuCases() {
    const render = new ComputeRender();
    const camera = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
    const width = 8,
        height = 7;
    const view = { camera, width, height, output: ['position', 'normal', 'featureId', 'depth', 'valid'] as const };
    const square = (left: number, right: number, z: number) => [
        left,
        -0.75,
        z,
        right,
        -0.75,
        z,
        right,
        0.75,
        z,
        left,
        0.75,
        z,
    ];
    // Draw the nearer face first. The later, farther face must lose the depth test.
    const surface = await render.prepare({
        mode: 'pixels',
        mesh: {
            positions: new Float32Array([...square(-0.75, 0, 0.25), ...square(-0.75, 0.75, 0.625)]),
            indices: new Uint32Array([0, 1, 2, 0, 2, 3, 4, 5, 6, 4, 6, 7]),
            ownerIndices: new Uint32Array([0, 0, 0xf0000001, 0xf0000001]),
        },
    });
    const mesh = { positions: new Float32Array(square(-1, 0, 0.875)), indices: new Uint32Array([0, 1, 2, 0, 2, 3]) };
    const engine = new AutkComputeEngine();
    const layers = [-1, 0].map((x, i) => ({
        id: 'layer-' + i,
        type: 'polygons' as const,
        collection: {
            type: 'FeatureCollection' as const,
            features: [
                {
                    type: 'Feature' as const,
                    properties: {},
                    autkId: i ? 2 ** 43 + 17 : 0,
                    geometry: {
                        type: 'Polygon' as const,
                        coordinates: [
                            [
                                [x, -1],
                                [x + 1, -1],
                                [x + 1, 1],
                                [x, 1],
                                [x, -1],
                            ],
                        ],
                    },
                },
            ],
        },
    }));
    const ids = await engine.renderPipeline({
        layers,
        camera,
        width: 2,
        height: 1,
        output: ['feature', 'valid'],
    });
    check(
        ids.valid.join() === '1,1' &&
            ids.featureAt(0)?.layerId === 'layer-0' &&
            ids.featureAt(1)?.layerId === 'layer-1' &&
            ids.featureAt(0)?.autkId === 0 &&
            ids.featureAt(1)?.autkId === 2 ** 43 + 17 &&
            !('features' in ids) && !('feature' in ids) && !('featureId' in ids),
        'Layer identity',
    );
    await rejects(() => engine.renderPipeline({ layers, camera, width, height, output: ['featureId'] }), /feature channel/);
    await engine.workspace(async gpu => {
        const pixels = await gpu.renderPipeline({ layers: [layers[1]], camera, width: 2, height: 1, output: ['feature'] });
        check(gpu.readbacks.reads === 0, 'Pixel identity stayed on the GPU');
        const featureAt = await pixels.readFeatures();
        check(featureAt(0) === undefined && featureAt(1)?.autkId === 2 ** 43 + 17, 'Background and large IDs');
    });
    const depthOnly = await engine.renderPipeline({ mesh, ...view, output: ['depth'] });
    check(depthOnly.depth instanceof Float32Array && !('normal' in depthOnly), 'Requested channels only');
    check(depthOnly.depth[width] === 0.875 && depthOnly.depth[7] === 1, 'Depth-only pass');
    await engine.workspace(async (gpu) => {
        const first = await gpu.renderPipeline({ mesh, ...view, output: ['valid'] });
        const second = await surface.runGpu(gpu, { ...view, output: ['valid'] });
        const overlap = await gpu.map({
            inputs: [first.valid, second.valid],
            rows: width * height,
            cols: 1,
            kind: 'u32',
            body: 'return x0[i] & x1[i];',
        });
        check(gpu.readbacks.reads === 0 && !('position' in first), 'Render passes stay on GPU');
        const result = await gpu.read(overlap);
        check(result.filter((v) => v === 1).length === 15, 'Overlapping coverage');
    });
    await rejects(() => surface.run({ ...view, output: [] }), /output/);
    await rejects(() => surface.run({ ...view, output: ['valid', 'valid'] }), /output/);
    const rays = await new ComputeRaycast().prepare({ mesh });
    const directional = await render.prepare({ mesh });
    const up = [0, 0, 1] as const;
    const sampling = { type: 'direction', direction: up } as const;
    const query = { type: 'closest' } as const;
    const projection = [0.72, 0, 0.2, 0, 0.72, 0, 0.1, 0, 1];
    try {
        await GpuWorkspace.run(async (gpu) => {
            await rejects(() => surface.runGpu(gpu, { ...view, width: 0 }), /dimensions/);
            await rejects(() => surface.runGpu(gpu, { ...view, camera: [1] }), /camera/);
            const controller = new AbortController();
            controller.abort();
            await rejects(() => surface.runGpu(gpu, { ...view, signal: controller.signal }), /AbortError/);
            const pixels = await surface.runGpu(gpu, view);
            const { position: positions, normal: normals, valid } = pixels;
            const options = { origins: positions, valid, sampling, query };
            const hits = await rays.runGpu(gpu, options);
            const counts = await gpu.zeros(width * height, 1, 'u32');
            await rays.scatter(gpu, options, {
                inputs: [],
                outputs: [counts],
                body: 'atomicAdd(&out0[originIndex],1u);',
            });
            const frames: number[] = [];
            const params: DirectionalOptions = {
                sampling: { type: 'directional-interval', start: up, end: up, samples: 60, includeEnd: false },
                resolution: 64,
                maxSlicesPerBatch: 13,
                output: 'masks',
                projection: (frame) => {
                    frames.push(frame.index);
                    return projection;
                },
            };
            const runs = await directional.runGpu(gpu, {
                ...params,
                receivers: {
                    positions,
                    normals,
                    valid,
                    bounds: [
                        [-1, -1, 0],
                        [1, 1, 1],
                    ],
                },
            });
            check(frames.length === 60 && frames.every((v, i) => v === i), 'Slice index reset across a batch');
            // No host copies between camera, traversal, depth rendering and this numerical operation.
            const match = await gpu.map({
                inputs: [hits, counts, runs],
                rows: width * height,
                cols: 1,
                kind: 'u32',
                body: 'return select(0u,1u,x0[row*6u]==x1[row] && x1[row]*60u==x2[row*6u]);',
            });
            check(gpu.readbacks.reads === 0, 'Unexpected readback between passes');
            const [pos, norm, ids, depth, mask, raw, summary, agreement] = await Promise.all(
                [positions, normals, pixels.featureId, pixels.depth, valid, hits, runs, match].map((m) => gpu.read(m)),
            );
            for (let i = 0; i < width * height; i++) {
                const x = (((i % width) + 0.5) * 2) / width - 1;
                const y = 1 - ((Math.floor(i / width) + 0.5) * 2) / height;
                const visible = Math.abs(x) < 0.75 && Math.abs(y) < 0.75;
                const blocked = visible && x < 0;
                const z = blocked ? 0.25 : 0.625;
                check(mask[i] === +visible && depth[i] === (visible ? z : 1), 'Depth or coverage ' + i);
                check(ids[i] === (visible && !blocked ? 0xf0000001 : 0), 'Feature identity ' + i);
                for (const [j, want] of [x, y, z].entries()) {
                    check(Math.abs(pos[3 * i + j] - (visible ? want : 0)) < 1e-5, 'Position ' + i);
                    check(norm[3 * i + j] === (visible && j === 2 ? 1 : 0), 'Normal ' + i);
                }
                check(raw[6 * i] === +blocked && agreement[i] === 1, 'Ray and depth disagree at ' + i);
                const expected = blocked ? [60, 60, 60, 60, 0xffffffff, 0x0fffffff] : [0, 0, 0, 0, 0, 0];
                check(
                    expected.every((v, j) => summary[6 * i + j] === v),
                    'Packed run ' + i,
                );
            }
            await rejects(() => rays.runGpu(gpu, { ...options, origins: valid }), /origins/);
            await rejects(() => rays.runGpu(gpu, { ...options, valid: normals }), /validity/);
            await GpuWorkspace.run(async (other) => {
                await rejects(() => rays.runGpu(other, options), /foreign/);
                await rejects(
                    () =>
                        directional.runGpu(other, {
                            ...params,
                            receivers: {
                                positions,
                                bounds: [
                                    [-1, -1, 0],
                                    [1, 1, 1],
                                ],
                            },
                        }),
                    /foreign/,
                );
            });
            await rejects(
                () =>
                    directional.runGpu(gpu, {
                        ...params,
                        receivers: {
                            positions,
                            bounds: [
                                [0, 1, 2],
                                [0, 0, 0],
                            ],
                        },
                    }),
                /bounds/,
            );
            gpu.release(positions);
            await rejects(() => rays.runGpu(gpu, options), /Released/);
            const again = await surface.runGpu(gpu, { ...view, camera: camera.map((v, i) => (i === 12 ? 3 : v)) });
            check(
                (await gpu.read(again.valid)).every((v) => v === 0),
                'Stale camera pixels',
            );
        });
    } finally {
        await Promise.all([surface.dispose(), rays.dispose(), directional.dispose()]);
    }
    await GpuWorkspace.run(async (gpu) => rejects(() => surface.runGpu(gpu, view), /disposed/));

    // A sloped triangle reveals incorrect interpolation of clip-space depth after division by w.
    const slope = await render.prepare({
        mesh: { positions: new Float32Array([-1, -1, 0, 1, -1, 1, 0, 1, 0.5]) },
        receivers: new Float32Array([-1, -1, 0, 1, 1, 1, 0, 0, 0.47, 0, 0, 0.53]),
    });
    try {
        const result = await slope.run({
            sampling: { type: 'directions', directions: [up] },
            projection,
            resolution: 256,
            biasMeters: 0,
        });
        check(result.blocked![2] === 1 && result.blocked![3] === 0, 'Perspective-correct comparison depth');
        const cropped = await slope.run({
            sampling: { type: 'directions', directions: [up, up] },
            projection: ({ index }) => (index ? [1, 0, 0, 0, 1, 0, 2, 0, 1] : projection),
            resolution: 256,
            biasMeters: 0,
            maxSlicesPerBatch: 1,
            output: 'masks',
        });
        check(cropped.masks![0][2] === 1 && cropped.masks![1][2] === 0, 'Per-slice clipping');
    } finally {
        await slope.dispose();
    }
    // z = (x + 1)/2 and clip w = z + 1. At NDC x = 1/4, local x = 3/7 and z = 5/7.
    const tilted = await render.prepare({
        mode: 'pixels',
        mesh: {
            positions: new Float32Array([-1, -1, 0, 1, -1, 1, 1, 1, 1, -1, 1, 0]),
            indices: new Uint32Array([0, 1, 2, 0, 2, 3]),
        },
    });
    try {
        await GpuWorkspace.run(async (gpu) => {
            const pixels = await tilted.runGpu(gpu, {
                camera: camera.map((v, i) => (i === 11 ? 1 : v)),
                output: ['position', 'depth'],
                width: 4,
                height: 1,
            });
            const p = await gpu.read(pixels.position);
            const z = await gpu.read(pixels.depth);
            check(
                Math.abs(p[6] - 3 / 7) < 1e-5 && Math.abs(p[8] - 5 / 7) < 1e-5 && Math.abs(z[2] - 5 / 12) < 1e-5,
                'Perspective-correct visible position',
            );
        });
    } finally {
        await tilted.dispose();
    }
    return { pixels: width * height, slices: 60, batches: 5 };
}

test('surface', gpuCase(runWebGpuCases));
