import { expect, test } from 'vitest';
import { Camera, polylineExpansionWGSL as expansion } from '@urban-toolkit/autk-core';
import type { FeatureCollection } from 'geojson';
import { assert, mapCase } from '../../../fixtures/map-scene';

test('line widths, road defaults and point sizes change picking coverage', mapCase(async ({ map, layer, pixels }) => {
    const source: FeatureCollection = { type: 'FeatureCollection', features: [{
        type: 'Feature', properties: { highway: 'motorway' },
        geometry: { type: 'LineString', coordinates: [[-50, 0], [50, 0]] },
    }] };
    map.loadCollection('lines', { collection: source, type: 'polylines' });
    map.loadCollection('roads', { collection: source, type: 'roads' });
    map.loadCollection('points', { collection: { type: 'FeatureCollection', features: [{ type: 'Feature',
        geometry: { type: 'Point', coordinates: [0, 0] }, properties: {} }] }, type: 'points' });
    const camera = new Camera();
    camera.setOrthographicBounds(-50, 50, -50, 50);
    async function coverage(id: string) {
        const target = layer(id);
        const ids = await pixels([target], target, [], camera);
        const sample = (x: number, y: number) => ids[(y * 128 + x) * 4];
        return [sample(64, 64), id === 'points' ? sample(74, 64) : sample(64, 74)];
    }
    map.updateRenderInfo('lines', { polylinesWidth: 3 });
    expect(await coverage('lines')).toEqual([1, 0]);
    map.updateRenderInfo('lines', { polylinesWidth: 20 });
    expect(await coverage('lines')).toEqual([1, 1]);
    expect(await coverage('roads')).toEqual([1, 1]);
    map.updateRenderInfo('roads', { polylinesWidth: 3 });
    expect(await coverage('roads')).toEqual([1, 0]);
    map.updateRenderInfo('points', { pointSize: 3 });
    expect(await coverage('points')).toEqual([1, 0]);
    map.updateRenderInfo('points', { pointSize: 20 });
    expect(await coverage('points')).toEqual([1, 1]);
}));

test('closed, acute, reversing and repeated vertices keep the first segment pickable', mapCase(async ({ map, layer, pixels }) => {
    map.setView({ center: { longitude: 0, latitude: 0 } });
    const camera = new Camera();
    camera.setOrthographicBounds(-50, 50, -50, 50);
    const paths = [
        [[0, 0], [30, 0], [30, 30]],
        [[0, 0], [30, 0], [30, 30], [0, 0]],
        [[0, 0], [30, 0], [0, 0.01]],
        [[0, 0], [30, 0], [0, 0], [30, 30]],
        [[0, 0], [0, 0], [30, 0]],
    ];
    for (let i = 0; i < paths.length; i++) {
        const id = `join-${i}`;
        map.loadCollection(id, { collection: { type: 'FeatureCollection', features: [{ type: 'Feature',
            geometry: { type: 'LineString', coordinates: paths[i] }, properties: {} }] }, type: 'polylines' });
        map.updateRenderInfo(id, { renderInfo: { polylinesWidth: 20 } });
        const ids = await pixels([layer(id)], layer(id), [], camera);
        expect(ids[(64 * 128 + 72) * 4], id).toBe(1);
    }

}));

test('the production WGSL expansion gives bounded miters and finite fallback normals', mapCase(async ({ device, resources }) => {
    const module = device.createShaderModule({ code: `${expansion}
        @group(0) @binding(0) var<storage, read_write> result: array<vec2f>;
        @compute @workgroup_size(1) fn main() {
            result[0] = expandPolyline(vec2f(0), vec2f(-10, 0), vec2f(0, 10), vec2f(1, 1), 10);
            result[1] = expandPolyline(vec2f(0), vec2f(-10, 0), vec2f(-10, 0), vec2f(1, 1), 10);
            result[2] = expandPolyline(vec2f(0), vec2f(-10, 0), vec2f(-10, 0.01), vec2f(1, 1), 10);
            result[3] = expandPolyline(vec2f(0), vec2f(0), vec2f(10, 0), vec2f(1, 1), 10);
            result[4] = expandPolyline(vec2f(0), vec2f(0), vec2f(0.0000001, 0), vec2f(1, 1), 10);
        }` });
    const compute = device.createComputePipeline({ layout: 'auto', compute: { module, entryPoint: 'main' } });
    const numericOutput = device.createBuffer({ size: 40, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC });
    const numericReadback = device.createBuffer({ size: 40, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
    resources.push(numericOutput, numericReadback);
    const encoder = device.createCommandEncoder();
    const pass = encoder.beginComputePass();
    pass.setPipeline(compute);
    pass.setBindGroup(0, device.createBindGroup({ layout: compute.getBindGroupLayout(0), entries: [{ binding: 0, resource: { buffer: numericOutput } }] }));
    pass.dispatchWorkgroups(1);
    pass.end();
    encoder.copyBufferToBuffer(numericOutput, 0, numericReadback, 0, 40);
    device.queue.submit([encoder.finish()]);
    await numericReadback.mapAsync(GPUMapMode.READ);
    const values = new Float32Array(numericReadback.getMappedRange()).slice();
    numericReadback.unmap();
    assert(values.every(Number.isFinite), 'Join produced non-finite coordinates');
    assert(Math.abs(values[0] + 5) < 0.001 && Math.abs(values[1] - 5) < 0.001, '90-degree miter is incorrect');
    assert(Math.abs(values[2]) < 0.001 && Math.abs(values[3] + 5) < 0.001, 'Reversal fallback is incorrect');
    assert(Math.hypot(values[4], values[5]) <= 5.001, 'Acute join exceeds bevel bound');
    assert(Math.abs(values[7] - 5) < 0.001 && Math.abs(values[9] - 5) < 0.001, 'Endpoint/tiny-segment width is incorrect');
}));
