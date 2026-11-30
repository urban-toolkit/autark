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
    await device.queue.onSubmittedWorkDone();
    if (uncaptured.length) throw new Error(`Uncaptured GPU errors: ${uncaptured.join('; ')}`);
    const info = device.adapterInfo;
    return { passed, adapter: { vendor: info.vendor, architecture: info.architecture, device: info.device, description: info.description } };
}
