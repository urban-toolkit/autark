import type { Feature, FeatureCollection, Geometry } from 'geojson';
import { ComputeRender } from '../src/compute-render';
import { getSharedGpuDevice } from '../src/device-manager';
import type { RenderAggregation, RenderLayer, RenderPipelineParams } from '../src/api';
import { expandCameraSamples, generateViewOrigins, resolveRenderViewpoints } from '../src/viewpoint';
import type { CameraSample } from '../src/viewpoint';

type Position = [number, number, number];

const collect = (...features: Feature[]): FeatureCollection => ({ type: 'FeatureCollection', features });
const eyes = (...positions: Position[]) => collect(...positions.map((coordinates): Feature => ({
    type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates },
})));
const box = (x0: number, y0: number, x1: number, y1: number, properties: Record<string, unknown>): Feature => ({
    type: 'Feature', properties, geometry: { type: 'Polygon', coordinates: [[[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]]] },
});

/** A level look, its bearing in degrees clockwise from north (+y). */
function look(collectionIndex: number, eye: Position, bearing: number): CameraSample {
    const angle = bearing * Math.PI / 180;
    return { collectionIndex, eye, lookAt: [eye[0] + Math.sin(angle), eye[1] + Math.cos(angle), eye[2]] };
}

/** Scenes whose numbers are worked out by hand, for 64 x 64 pixels through a 90 degree lens, and requests that must agree to the pixel. */
async function runHandCases(): Promise<string[]> {
    const passed: string[] = [];
    const expectSame = (name: string, actual: unknown, expected: unknown) => {
        if (JSON.stringify(actual) !== JSON.stringify(expected)) {
            throw new Error(`${name}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
        }
        passed.push(name);
    };
    const measure = async (params: RenderPipelineParams, render = new ComputeRender()) =>
        (await render.run({ coordinateOrigin: [0, 0], ...params })).features.map(feature => feature.properties!.compute.render);
    const withSky: RenderAggregation = { type: 'classes', includeBackground: true, backgroundLayerType: 'sky' };
    const withPixels: RenderAggregation = { type: 'objects', coverage: 'tile-pixels' };

    // 500 m up, 50 m south of a wall 1,000 m tall that runs from straight ahead to 100 m east.
    const high: Position = [0, 0, 500];
    const wall: RenderLayer = { id: 'wall', type: 'buildings', collection: collect(box(0, 50, 100, 60, { height: 1000 })) };
    const bearings = await measure({ layers: [wall], aggregation: withSky, viewpoints: {
        collection: eyes(high, high, high, high), samples: [0, 90, 180, 270].map((bearing, row) => look(row, high, bearing)),
    } });
    expectSame('half-a-view-by-bearing', bearings.map(({ classes }) => classes.buildings), [0.5, 0.25, 0, 0]);

    // The wall fills 14, 32 and 39 of the 64 columns. The last row has all three samples.
    const turns = [-30, 0, 30];
    const turned = await measure({ layers: [wall], aggregation: withSky, viewpoints: {
        collection: eyes(high, high, high, high),
        samples: [...turns.map((turn, row) => look(row, high, turn)), ...turns.map(turn => look(3, high, turn))],
    } });
    expectSame('three-turns-and-their-mean', turned.map(({ sampleCount, classes }) => [sampleCount, classes.buildings]),
        [[1, 14 / 64], [1, 32 / 64], [1, 39 / 64], [3, 85 / 192]]);

    // The same far from [0, 0], for a row without a place of its own: the origin is the first sample's.
    const [east, north] = [583351.85, 4507366.25];
    const placeless = await new ComputeRender().run({
        layers: [{ ...wall, collection: collect(box(east, north + 50, east + 100, north + 60, { height: 1000 })) }],
        viewpoints: { collection: { type: 'FeatureCollection', features: [{ type: 'Feature', properties: {}, geometry: null as unknown as Geometry }] },
            samples: turns.map(turn => look(0, [east, north, 500], turn)) },
        aggregation: withSky,
    });
    expectSame('samples-of-a-row-without-a-place', placeless.features[0].properties!.compute.render.classes.buildings, 85 / 192);

    // A tower 20 m wide and 40 m away, in two blocks that meet at the height of the eye.
    const { geometry: footprint } = box(-10, 40, 10, 60, {});
    const blocks = [{ min_height: 0, height: 30 }, { min_height: 30, height: 60 }];
    const seen = (collection: FeatureCollection) => measure({
        layers: [{ id: 'city', type: 'buildings', collection, objectIdProperty: 'building_id' }], aggregation: withPixels,
        viewpoints: { collection: eyes([0, 0, 30]), samples: [0, 90, 180, 270].map(bearing => look(0, [0, 0, 30], bearing)) },
    });
    const fills = (visiblePixels: number) => ({ visible: true, sampleRatio: 1 / 4, coverage: { visiblePixels, totalPixels: 4 * 4096, fraction: visiblePixels / (4 * 4096) } });
    expectSame('two-blocks-of-one-building', await seen(collect({
        type: 'Feature', properties: { building_id: 'tower', parts: blocks.map((block, geometryIndex) => ({ ...block, geometryIndex })) },
        geometry: { type: 'GeometryCollection', geometries: [footprint, footprint] },
    })), [{ sampleCount: 4, objects: { 'city:tower': fills(16 * 48) } }]);
    expectSame('two-blocks-of-two-buildings', await seen(collect(...blocks.map((block, i): Feature => ({
        type: 'Feature', properties: { building_id: ['low', 'high'][i], ...block }, geometry: footprint,
    })))), [{ sampleCount: 4, objects: { 'city:low': fills(16 * 24), 'city:high': fills(16 * 24) } }]);

    // A building fills the left half, and a crown half as tall as the view the right half.
    const shares = (names: (string | undefined)[]) => measure({
        layers: [box(-100, 50, 0, 60, { height: 1000 }), box(0, 50, 100, 60, { height: 50 })].map((feature, i) => ({
            id: `layer-${i}`, type: 'buildings', countAs: names[i], collection: collect(feature),
        })), aggregation: withSky, viewpoints: { collection: eyes([0, 0, 50]), samples: [look(0, [0, 0, 50], 0)] },
    });
    expectSame('two-classes-of-one-type', await shares(['building', 'tree']), [{ sampleCount: 1, classes: { building: 0.5, tree: 0.25, sky: 0.25 } }]);
    expectSame('one-class-of-two-layers', await shares(['city', 'city']), [{ sampleCount: 1, classes: { city: 0.75, sky: 0.25 } }]);
    expectSame('no-class-named', await shares([undefined, undefined]), [{ sampleCount: 1, classes: { buildings: 0.75, sky: 0.25 } }]);

    // Two walls 150 m tall and 100 m apart, straight up from the ground and from 50 m: 22 and 32 of the 64 columns.
    // No new option is used, and these are the numbers that release 5.0.0 gives.
    const street = await measure({
        layers: [{ id: 'walls', type: 'buildings', collection: collect(box(-90, -250, -50, 250, { height: 150 }), box(50, -250, 90, 250, { height: 150 })) }],
        aggregation: withSky, viewpoints: { collection: eyes([0, 0, 0], [0, 0, 50]), sampling: { directions: 1, pitchDeg: 90 } },
    });
    expectSame('street-from-below', street, [22 / 64, 32 / 64].map(sky => ({ sampleCount: 1, classes: { buildings: 1 - sky, sky } })));

    // A small town, for requests that must agree in every pixel.
    const town: RenderLayer = { id: 'town', type: 'buildings', objectIdProperty: 'building_id', collection: collect(...Array.from({ length: 40 }, (_, i) => {
        const x = (30 + 4 * i) * Math.cos(2.4 * i);
        const y = (30 + 4 * i) * Math.sin(2.4 * i);
        return box(x - 5 - i % 4, y - 6, x + 6, y + 5 + i % 3, { height: 10 + 7 * i % 60, building_id: `b${i}` });
    })) };
    const viewers = eyes(...Array.from({ length: 7 }, (_, i): Position => [3 * i - 9, 2 * i - 6, 5 + 9 * i]));
    const sampling = { directions: 5, azimuthOffsetDeg: 17, pitchDeg: -8 };
    const strategy = { type: 'building-windows', floors: 2 } as const;
    const windows = resolveRenderViewpoints({ collection: town.collection, strategy });
    for (const aggregation of [withSky, { type: 'objects' }, withPixels] as RenderAggregation[]) {
        const params: RenderPipelineParams = { layers: [town], aggregation, viewpoints: { collection: viewers, sampling } };
        const whole = await measure(params);
        const name = 'coverage' in aggregation ? 'pixels' : aggregation.type;
        expectSame(`${name}-by-samples`, await measure({ ...params,
            viewpoints: { collection: viewers, samples: expandCameraSamples(generateViewOrigins(viewers), sampling) },
        }), whole);
        expectSame(`${name}-of-windows-by-samples`, await measure({ ...params, viewpoints: { collection: windows.collection, samples: windows.samples } }),
            await measure({ ...params, viewpoints: { collection: town.collection, strategy } }));
        for (const count of [1, 4]) {
            const render = new ComputeRender();
            render['samplesPerSubmission'] = () => count;
            expectSame(`${name}-in-submissions-of-${count}`, await measure(params, render), whole);
        }
    }

    // Counting pixels leaves the visibility as it is, and every pixel is one object's or the sky's.
    const viewpoints = { collection: viewers, sampling };
    const visibility = await measure({ layers: [town], viewpoints, aggregation: { type: 'objects' } });
    const pixels = await measure({ layers: [town], viewpoints, aggregation: withPixels });
    const sky = await measure({ layers: [town], viewpoints, aggregation: withSky });
    expectSame('pixels-leave-visibility', JSON.parse(JSON.stringify(pixels, (key, value) => key === 'coverage' ? undefined : value)), visibility);
    const total = sampling.directions * 4096;
    expectSame('pixels-of-objects-and-sky-add-up', pixels.map(({ objects }, row) => (Object.values(objects) as { coverage: { visiblePixels: number } }[])
        .reduce((sum, { coverage }) => sum + coverage.visiblePixels, Math.round(sky[row].classes.sky * total))), pixels.map(() => total));

    // All 35 samples as those of one viewer, in batches of 20 and 15: the sum of two requests of as many.
    const samples = expandCameraSamples(generateViewOrigins(viewers), sampling).map(sample => ({ ...sample, collectionIndex: 0 }));
    const totals = async (requests: CameraSample[][], render?: ComputeRender) => {
        const sums: Record<string, [number, number]> = {};
        for (const request of requests) {
            const [{ sampleCount, objects }] = await measure({ layers: [town], aggregation: withPixels, viewpoints: { collection: eyes([0, 0, 0]), samples: request } }, render);
            for (const [key, metric] of Object.entries(objects) as [string, { sampleRatio: number; coverage: { visiblePixels: number } }][]) {
                sums[key] ??= [0, 0];
                sums[key][0] += Math.round(metric.sampleRatio * sampleCount);
                sums[key][1] += metric.coverage.visiblePixels;
            }
        }
        return Object.entries(sums).sort(([a], [b]) => a < b ? -1 : 1);
    };
    const batched = new ComputeRender();
    batched['computeMaxBatchSize'] = () => 20;
    expectSame('pixels-over-two-batches', await totals([samples], batched), await totals([samples.slice(0, 20), samples.slice(20)]));
    return passed;
}

/** Real GPU regressions for planar object uploads; pass this module to run-webgpu.mjs. */
export async function runWebGpuCases() {
    const device = await getSharedGpuDevice();
    const uncaptured: string[] = [];
    device.addEventListener('uncapturederror', event => uncaptured.push(event.error.message));
    const cases: { name: string; type: RenderLayer['type']; geometry: Geometry }[] = [
        { name: 'polygon-fill-3-vertices', type: 'polygons', geometry: { type: 'LineString', coordinates: [[-20, -20], [20, -20], [0, 20]] } },
        { name: 'polyline-9-buffered-vertices', type: 'polylines', geometry: { type: 'LineString', coordinates: [[-15, -5], [-5, 5], [5, -5], [15, 5]] } },
    ];
    for (const count of [6, 9]) {
        const ring = Array.from({ length: count - 1 }, (_, i) => {
            const angle = 2 * Math.PI * i / (count - 1);
            return [20 * Math.cos(angle), 20 * Math.sin(angle)];
        });
        ring.push([...ring[0]]);
        cases.push({ name: `polygon-${count}-vertices`, type: 'polygons', geometry: { type: 'Polygon', coordinates: [ring] } });
    }
    cases.push({ name: 'building-xyz', type: 'buildings', geometry: { type: 'Polygon', coordinates: [[[-10, -10], [10, -10], [10, 10], [-10, 10], [-10, -10]]] } });
    const passed: string[] = [];
    for (const fixture of cases) {
        const params: RenderPipelineParams = {
            layers: [{ id: 'mesh', type: fixture.type, collection: { type: 'FeatureCollection', features: [
                { type: 'Feature', properties: { height: 10 }, geometry: fixture.geometry },
            ] } }],
            viewpoints: {
                collection: { type: 'FeatureCollection', features: [{ type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: [0, 0, 50] } }] },
                sampling: { directions: 1, pitchDeg: -90 },
            },
            coordinateOrigin: [0, 0], tileSize: 32, aggregation: { type: 'objects' },
        };
        device.pushErrorScope('validation');
        let validationError: GPUError | null;
        try {
            const objects = await new ComputeRender().run(params);
            const metrics = Object.values(objects.features[0].properties!.compute.render.objects) as { visible: boolean; sampleRatio: number }[];
            if (metrics.length !== 1 || !metrics[0].visible || metrics[0].sampleRatio !== 1) {
                throw new Error(`${fixture.name}: expected one visible object, got ${JSON.stringify(metrics)}`);
            }
            const classes = await new ComputeRender().run({ ...params, aggregation: { type: 'classes' } });
            if (!(classes.features[0].properties!.compute.render.classes[fixture.type] > 0)) {
                throw new Error(`${fixture.name}: class aggregation did not see the mesh`);
            }
        } finally {
            validationError = await device.popErrorScope();
        }
        if (validationError) throw new Error(`${fixture.name}: GPU validation: ${validationError.message}`);
        passed.push(fixture.name);
    }
    const failureParams: RenderPipelineParams = {
        layers: [{ id: 'mesh', type: 'polygons', collection: { type: 'FeatureCollection', features: [
            { type: 'Feature', properties: {}, geometry: cases[0].geometry },
        ] } }],
        viewpoints: { collection: { type: 'FeatureCollection', features: [
            { type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: [0, 0, 50] } },
        ] }, sampling: { pitchDeg: -90 } },
        aggregation: { type: 'objects' }, tileSize: 32,
    };
    for (const tileSize of [0, -8]) {
        try {
            await new ComputeRender().run({ ...failureParams, tileSize });
            throw new Error('Invalid tile size was accepted');
        } catch (error) {
            if (!(error instanceof Error) || !error.message.includes('tileSize must be a positive integer multiple of 8')) throw error;
        }
        passed.push(`invalid-tile-size-${tileSize}`);
    }
    const invalid = new ComputeRender();
    const getPipeline = invalid['getRenderPipeline'].bind(invalid);
    invalid['getRenderPipeline'] = gpu => {
        gpu.createShaderModule({ code: '@vertex fn main() -> @builtin(position) vec4f { return undefined_render_symbol; }' });
        return getPipeline(gpu);
    };
    try {
        await invalid.run(failureParams);
        throw new Error('Invalid render shader resolved with zero metrics');
    } catch (error) {
        if (!(error instanceof Error) || !error.message.includes('ComputeRender: GPU validation error') || !error.message.includes('undefined_render_symbol')) throw error;
        passed.push('render-gpu-validation-error-rejected');
    }
    invalid['getRenderPipeline'] = getPipeline;
    const recovered = await invalid.run(failureParams);
    if (!recovered.features[0].properties!.compute.render.objects['mesh:0']?.visible) throw new Error('Render did not recover after a GPU validation error');
    passed.push('render-recovery-after-gpu-error');
    passed.push(...await runHandCases());
    await device.queue.onSubmittedWorkDone();
    if (uncaptured.length) throw new Error(`Uncaptured GPU errors: ${uncaptured.join('; ')}`);
    const info = device.adapterInfo;
    return { passed, adapter: { vendor: info.vendor, architecture: info.architecture, device: info.device, description: info.description } };
}
