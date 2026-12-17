import type { Geometry } from 'geojson';
import { ComputeRender } from '../src/compute-render';
import { getSharedGpuDevice } from '../src/device-manager';
import type { RenderLayer, RenderPipelineParams } from '../src/api';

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
        const objectId = 2 ** 40 + 17;
        Object.assign(params.layers[0].collection.features[0], { autkId: objectId });
        Object.assign(params.viewpoints.collection.features[0], { autkId: 73 });
        device.pushErrorScope('validation');
        let validationError: GPUError | null;
        try {
            const objects = await new ComputeRender().run(params);
            if (Reflect.get(objects.features[0], 'autkId') !== 73 ||
                !objects.features[0].properties!.compute.render.objects[`mesh:${objectId}`]?.visible) {
                throw new Error(`${fixture.name}: missing viewpoint or object identity`);
            }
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
    const reordered = structuredClone(failureParams);
    const points = reordered.viewpoints.collection.features;
    Object.assign(points[0], { autkId: 97 });
    points.push(Object.assign(structuredClone(points[0]), { autkId: 0 }));
    const pending = new ComputeRender().run(reordered);
    points.reverse();
    const output = await pending;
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
