import { ensureAutkIds, type AutkId } from '@urban-toolkit/autk-core';
import { expect, test } from 'vitest';
import { expandCameraSamples, generateViewOrigins, GpuWorkspace, type CameraSample, type RenderObjectMetric } from '../../../../../../src';
import { gpuCase } from '../../../../../../../test/fixtures/webgpu';
import '../../../../../fixtures/gpu-errors';
import { forkSamples, roadForks } from '../../../../../../../autk-core/test/fixtures/road-forks';
import type { Feature, FeatureCollection, Geometry, Point } from 'geojson';
import { ComputeRender } from '../../../../../../src/pipelines/render/render';
import { getSharedGpuDevice } from '../../../../../../src/workspace/runtime/device-manager';
import type { RenderLayer, RenderPipelineParams } from '../../../../../../src/pipelines/types';

/** Real GPU regressions for planar object uploads. */
async function runWebGpuCases() {
    const device = await getSharedGpuDevice();
    const uncaptured: string[] = [];
    device.addEventListener('uncapturederror', event => uncaptured.push(event.error.message));
    const cases: { name: string; type: NonNullable<RenderLayer['type']>; infer?: boolean; geometry: Geometry }[] = [
        { name: 'polygon-fill-3-vertices', type: 'polygons', geometry: { type: 'LineString', coordinates: [[-20, -20], [20, -20], [0, 20]] } },
        { name: 'polyline-centerline', type: 'polylines', geometry: { type: 'LineString', coordinates: [[-15, -5], [-5, 5], [5, -5], [15, 5]] } },
    ];
    cases.push({
        name: 'nested-polyline', type: 'polylines', infer: true,
        geometry: { type: 'GeometryCollection', geometries: [{ type: 'GeometryCollection', geometries: [cases[1].geometry] }] },
    });
    for (const count of [6, 9]) {
        const ring = Array.from({ length: count - 1 }, (_, i) => {
            const angle = 2 * Math.PI * i / (count - 1);
            return [20 * Math.cos(angle), 20 * Math.sin(angle)];
        });
        ring.push([...ring[0]]);
        cases.push({ name: `polygon-${count}-vertices`, infer: count === 6, type: 'polygons', geometry: { type: 'Polygon', coordinates: [ring] } });
    }
    cases.push({ name: 'building-xyz', type: 'buildings', geometry: { type: 'Polygon', coordinates: [[[-10, -10], [10, -10], [10, 10], [-10, 10], [-10, -10]]] } });
    const passed: string[] = [];
    for (const fixture of cases) {
        const params: RenderPipelineParams = {
            layers: [{ id: 'mesh', ...(fixture.infer ? {} : { type: fixture.type }), collection: { type: 'FeatureCollection', features: [
                { type: 'Feature', properties: { height: 10 }, geometry: fixture.geometry },
            ] } }],
            viewpoints: {
                collection: { type: 'FeatureCollection', features: [{ type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: [0, 0, 50] } }] },
                sampling: { directions: 1, pitchDeg: -90 },
            },
            coordinateOrigin: [0, 0], tileSize: 32, aggregation: { type: 'objects' },
        };
        const objectId = 2 ** 40 + 17;
        Object.assign(params.layers[0].collection.features[0], { autkId: objectId });
        if (fixture.name === 'polyline-centerline') {
            params.layers[0].collection.features.unshift({
                type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: [0, 0] },
            });
        }
        Object.assign(params.viewpoints.collection.features[0], { autkId: 73 });
        device.pushErrorScope('validation');
        let validationError: GPUError | null;
        try {
            const objects = await new ComputeRender().run(params);
            if (objects.features[0].autkId !== 73 ||
                !objects.features[0].properties!.compute.render.objects[`mesh:${objectId}`]?.visible) {
                throw new Error(`${fixture.name}: missing viewpoint or object identity`);
            }
            const metrics = Object.values(objects.features[0].properties!.compute.render.objects) as RenderObjectMetric[];
            expect(metrics[0]).toMatchObject({ autkId: objectId, layerId: 'mesh', objectId: String(objectId) });
            if (metrics.length !== 1 || !metrics[0].visible || metrics[0].sampleRatio !== 1) {
                throw new Error(`${fixture.name}: expected one visible object, got ${JSON.stringify(metrics)}`);
            }
            if (fixture.type === 'buildings') {
                const covered = await new ComputeRender().run({ ...params, aggregation: { type: 'objects', coverage: 'tile-pixels' } });
                const metric = covered.features[0].properties!.compute.render.objects[`mesh:${objectId}`];
                // A 20 m square at 40 m distance covers 8 x 8 pixels at 90 degrees.
                if (metric.sampleRatio !== 1 || metric.coverage.visiblePixels !== 64 ||
                    metric.coverage.totalPixels !== 1024 || metric.coverage.fraction !== 1/16 || 'coverage' in metrics[0]) {
                    throw new Error('Incorrect projected coverage: ' + JSON.stringify(metric));
                }
                for (const scale of [0.25, 6]) {
                    const scaled = await new ComputeRender().run({
                        // Keep the walls outside the view when the scaled roof is above the camera.
                        ...params, camera: { fov: 5 }, layers: [{ ...params.layers[0], buildingHeightScale: scale }],
                    });
                    const visible = scaled.features[0].properties!.compute.render.objects[`mesh:${objectId}`]?.visible;
                    if (!!visible !== (scale < 1)) throw new Error(`Unexpected roof visibility at scale ${scale}`);
                }
                passed.push('building-height-scale');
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
    // A narrow downward camera sees only the previously empty side of the bend.
    const corners = await new ComputeRender().run({
        layers: [{ id: 'bend', type: 'roads', objectIdProperty: 'name', collection: { type: 'FeatureCollection', features: [
            { type: 'Feature', properties: { name: 'west' }, geometry: { type: 'LineString', coordinates: [[-15, 0], [0, 0]] } },
            { type: 'Feature', properties: { name: 'north' }, geometry: { type: 'LineString', coordinates: [[0, 0], [0, 15]] } },
        ] } }],
        viewpoints: { collection: { type: 'FeatureCollection', features: [
            { type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: [0.6, -2, 3] } },
            { type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: [2, -0.6, 3] } },
        ] }, sampling: { directions: 1, pitchDeg: -90 } },
        aggregation: { type: 'objects' }, camera: { fov: 5 }, coordinateOrigin: [0, 0], tileSize: 32,
    });
    const owners = corners.features.map(f => Object.keys(f.properties!.compute.render.objects).join(','));
    if (owners.join('/') !== 'bend:west/bend:north') throw new Error(`Unexpected corner ownership: ${owners}`);
    passed.push('road-join-object-ownership');

    const forks = await new ComputeRender().run({
        layers: [{ id: 'forks', type: 'roads', collection: roadForks }],
        viewpoints: { collection: { type: 'FeatureCollection', features: forkSamples.map<Feature<Point>>(([x, y]) => ({
            type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: [x, y, 3] },
        })) }, sampling: { directions: 1, pitchDeg: -90 } },
        aggregation: { type: 'objects' }, camera: { fov: 3 }, coordinateOrigin: [0, 0], tileSize: 32,
    });
    for (const feature of forks.features) {
        if (!Object.keys(feature.properties!.compute.render.objects).length) throw new Error('Gap at unequal-width fork');
    }
    passed.push('unequal-width-road-forks');

    // A uniform override moves the road boundary from 10 to 1 on either side.
    const thin = await new ComputeRender().run({
        layers: [{ id: 'thin', type: 'roads', polylinesWidth: 2, collection: { type: 'FeatureCollection', features: [
            { type: 'Feature', properties: { highway: 'motorway' }, geometry: { type: 'LineString', coordinates: [[-20, 0], [20, 0]] } },
        ] } }],
        viewpoints: { collection: { type: 'FeatureCollection', features: [0.8, 1.2].map<Feature<Point>>(y => ({
            type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: [0, y, 3] },
        })) }, sampling: { directions: 1, pitchDeg: -90 } },
        aggregation: { type: 'objects' }, camera: { fov: 3 }, coordinateOrigin: [0, 0], tileSize: 32,
    });
    const counts = thin.features.map(f => Object.keys(f.properties!.compute.render.objects).length);
    if (counts.join() !== '1,0') throw new Error(`Unexpected road coverage: ${counts}`);
    passed.push('road-width-override');

    const failureParams = {
        layers: [{ id: 'mesh', type: 'polygons', collection: { type: 'FeatureCollection', features: [
            { type: 'Feature', properties: {}, geometry: cases[0].geometry },
        ] } }],
        viewpoints: { collection: { type: 'FeatureCollection', features: [
            { type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: [0, 0, 50] } },
        ] }, sampling: { pitchDeg: -90 } },
        aggregation: { type: 'objects' }, tileSize: 32,
    } satisfies RenderPipelineParams;
    const reordered = structuredClone(failureParams);
    const points = reordered.viewpoints.collection.features;
    Object.assign(points[0], { autkId: 97 });
    points.push(Object.assign(structuredClone(points[0]), { autkId: 0 }));
    const pending = new ComputeRender().run(reordered);
    points.reverse();
    Object.assign(points[0], { autkId: 99 });
    Object.assign(points[0].properties, { changed: true });
    const output = await pending;
    if (output.features.some(f => f.properties?.changed)) throw new Error('Render retained mutable attributes');
    if (output.features.map(feature => Reflect.get(feature, 'autkId')).join() !== '97,0') {
        throw new Error('Render results lost the dispatch order');
    }
    passed.push('render-session-ids-after-reordering');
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
    const recoveredId = Reflect.get(failureParams.layers[0].collection.features[0], 'autkId');
    if (!recovered.features[0].properties!.compute.render.objects[`mesh:${recoveredId}`]?.visible) throw new Error('Render did not recover after a GPU validation error');
    passed.push('render-recovery-after-gpu-error');
    await device.queue.onSubmittedWorkDone();
    if (uncaptured.length) throw new Error(`Uncaptured GPU errors: ${uncaptured.join('; ')}`);
    const info = device.adapterInfo;
    return { passed, adapter: { vendor: info.vendor, architecture: info.architecture, device: info.device, description: info.description } };
}

test('render', gpuCase(runWebGpuCases));

/** A block 50 m north of [0, 0], from west to east. */
function block(west: number, east: number, height: number): RenderLayer['collection'] {
    return { type: 'FeatureCollection', features: [{ type: 'Feature', properties: { height }, geometry: {
        type: 'Polygon', coordinates: [[[west, 50], [east, 50], [east, 60], [west, 60], [west, 50]]],
    } }] };
}

test('layers of one type count as separate classes', gpuCase(async () => {
    // Seen north from 50 m up, the tower fills the left half. The crown reaches the horizon and fills the lower right quarter.
    const params = (tower?: string, crown?: string): RenderPipelineParams => ({
        layers: [
            { id: 'tower', type: 'buildings', countAs: tower, collection: block(-100, 0, 1000) },
            { id: 'crown', type: 'buildings', countAs: crown, collection: block(0, 100, 50) },
        ],
        viewpoints: { collection: { type: 'FeatureCollection', features: [
            { type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: [0, 0, 50] } },
        ] }, sampling: { azimuthOffsetDeg: 90 } },
        aggregation: { type: 'classes', includeBackground: true, backgroundLayerType: 'sky' },
    });
    const classes = async (tower?: string, crown?: string) =>
        (await new ComputeRender().run(params(tower, crown))).features[0].properties!.compute.render.classes;
    expect(await classes('building', 'tree')).toEqual({ building: 0.5, tree: 0.25, sky: 0.25 });
    expect(await classes('city', 'city')).toEqual({ city: 0.75, sky: 0.25 });
    expect(await classes()).toEqual({ buildings: 0.75, sky: 0.25 });
    await GpuWorkspace.run(async gpu => {
        const result = await gpu.renderPipeline(params('building', 'tree'));
        expect(result.classes).toEqual(['building', 'tree', 'sky']);
        expect([...(await gpu.readById(await result.classShare('tree'))).values()]).toEqual([0.25]);

        const name = '__proto__';
        const shares = await classes('building', name);
        const device = await gpu.renderPipeline(params('building', name));
        expect(Object.prototype.hasOwnProperty.call(shares, name)).toBe(true);
        expect(shares[name]).toBe(0.25);
        expect([...(await gpu.readById(await device.classShare(name))).values()]).toEqual([shares[name]]);
    });
    return { status: 'passed' };
}));

test('given camera samples count for their own viewpoints', gpuCase(async () => {
    // From 500 m up, a wall 1,000 m tall that starts straight ahead and ends 100 m east
    // fills the right half of the view north and the left quarter of the view east.
    const render = new ComputeRender();
    const layers: RenderLayer[] = [{ id: 'wall', type: 'buildings', collection: block(0, 100, 1000) }];
    const eye: CameraSample['eye'] = [0, 0, 500];
    const look = (autkId: AutkId, bearing: number): CameraSample => {
        const angle = bearing * Math.PI / 180;
        return { autkId, eye: [...eye], lookAt: [eye[0] + Math.sin(angle), eye[1] + Math.cos(angle), eye[2]] };
    };
    const collection = ensureAutkIds<FeatureCollection>({ type: 'FeatureCollection', features: [6, 0, 2 ** 40 + 3, 5].map(autkId => ({
        type: 'Feature', autkId, properties: {}, geometry: { type: 'Point', coordinates: eye },
    })) });
    const [none, north, east, around] = collection.features.map(feature => feature.autkId);
    const samples = [look(around, 270), look(east, 90), look(around, 0), look(north, 0), look(around, 90), look(around, 180)];
    const pending = render.run({ layers, viewpoints: { collection, samples }, aggregation: { type: 'classes' } });
    samples.forEach(sample => { sample.autkId = none; });
    expect((await pending).features.map(({ autkId, properties }) => [autkId, properties!.compute.render])).toEqual([
        [none, { sampleCount: 0, classes: { buildings: 0 } }],
        [north, { sampleCount: 1, classes: { buildings: 0.5 } }],
        [east, { sampleCount: 1, classes: { buildings: 0.25 } }],
        [around, { sampleCount: 4, classes: { buildings: 0.1875 } }],
    ]);

    // The samples of a sampling give its own result.
    const sampling = { directions: 5, azimuthOffsetDeg: 17, pitchDeg: -8 };
    const expanded = expandCameraSamples(generateViewOrigins(collection), sampling);
    for (const aggregation of [{ type: 'classes', includeBackground: true }, { type: 'objects', coverage: 'tile-pixels' }] as const) {
        expect(await render.run({ layers, viewpoints: { collection, samples: expanded }, aggregation }))
            .toEqual(await render.run({ layers, viewpoints: { collection, sampling }, aggregation }));
    }
    return { status: 'passed' };
}));

test('scaling a near-vertical view direction preserves corner coverage', gpuCase(async () => {
    const render = new ComputeRender();
    const collection = ensureAutkIds<FeatureCollection<null>>({
        type: 'FeatureCollection', features: [{ type: 'Feature', properties: {}, geometry: null }],
    });
    const { autkId } = collection.features[0];
    // At height 10 and a 90 degree field of view, the square covers six pixel centers on each axis.
    const ground: RenderLayer = {
        id: 'corner', type: 'polygons',
        collection: { type: 'FeatureCollection', features: [{
            type: 'Feature', properties: {}, geometry: {
                type: 'Polygon', coordinates: [[[7.5, 7.5], [9.5, 7.5], [9.5, 9.5], [7.5, 9.5], [7.5, 7.5]]],
            },
        }] },
    };
    for (const scale of [1, 8]) {
        const offset = scale * 2 ** -21;
        const result = await render.run({
            layers: [ground], tileSize: 64, aggregation: { type: 'classes' },
            viewpoints: { collection, samples: [{ autkId, eye: [0, 0, 10], lookAt: [offset, offset, 10 - scale] }] },
        });
        expect(result.features[0].geometry).toBeNull();
        expect(result.features[0].properties!.compute.render.classes.polygons).toBe(36 / 4096);
    }
    return { status: 'passed' };
}));
