import { test } from 'vitest';
import { gpuCase } from '../../../../../../test/fixtures/webgpu';
import type { AutkMap } from '@urban-toolkit/autk-map';
import type { FeatureCollection } from 'geojson';
import { IMPACT_CONTEXT, IMPACT_ROADS, UrbaneMap } from '../../../../../src/urbane/src/map';

/** Checks visible pixels, not just selection state, through Urbane's production map wrapper. */
async function runWebGpuCases() {
    const canvas = document.createElement('canvas');
    canvas.style.cssText = 'width:128px;height:128px';
    document.body.append(canvas);
    const view = new UrbaneMap(canvas);
    const map = (view as unknown as { map: AutkMap }).map;
    let readback: GPUBuffer | undefined;
    try {
        await map.init();
        map.renderer.resize(128, 128, 1);
        map.camera.resize(128, 128);
        map.style.setHighlightColor('#00ff00');
        const context: FeatureCollection = { type: 'FeatureCollection', features: [{ type: 'Feature', properties: { height: 5 },
            geometry: { type: 'Polygon', coordinates: [[[-40, 30], [-30, 30], [-30, 40], [-40, 40], [-40, 30]]] },
        }] };
        // Proposals open only after drill-down has mounted the active buildings.
        map.loadCollection('active_buildings', { collection: context, type: 'buildings' });
        view.beginImpact(context);
        const site = { type: 'Feature' as const, properties: { building_id: 'site', height: 5 }, geometry: {
            type: 'Polygon' as const, coordinates: [[[20, 30], [60, 30], [60, 70], [20, 70], [20, 30]]],
        } };
        view.showImpact(site, site, undefined, 'proposed', [{ id: 'site', existing: 20, proposed: 10, delta: -10 }]);
        const roads: FeatureCollection = { type: 'FeatureCollection', features: [{ type: 'Feature', ...{ autkId: 0 }, properties: {},
            geometry: { type: 'LineString', coordinates: [[-80, 0], [80, 0]] },
        }] };
        map.loadCollection('table_osm_roads', { collection: roads, type: 'roads' });
        view.showSkyImpact(roads, [{ id: map.getFeatureIds('table_osm_roads')[0], existing: 50, proposed: 25, delta: -25 }], 'proposed', true);
        map.fitBounds([-100, -100, 100, 100]);
        const camera = JSON.stringify(map.camera.saveState());
        readback = map.renderer.device.createBuffer({ size: 128 * 512, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
        const pixels = async () => {
            const finish = map.renderer.finish.bind(map.renderer);
            map.renderer.finish = () => {
                map.renderer.commandEncoder.copyTextureToBuffer({ texture: canvas.getContext('webgpu')!.getCurrentTexture() },
                    { buffer: readback!, bytesPerRow: 512 }, [128, 128]);
                finish();
            };
            try {
                (map as unknown as { _flatRenderPath: { renderFrame(): void } })._flatRenderPath.renderFrame();
            } finally { map.renderer.finish = finish; }
            await readback!.mapAsync(GPUMapMode.READ);
            const bytes = new Uint8Array(readback!.getMappedRange()).slice();
            readback!.unmap();
            let green = 0;
            for (let i = 0; i < bytes.length; i += 4) if (bytes[i] < 30 && bytes[i + 1] > 100 && bytes[i + 2] < 30) green++;
            return green;
        };
        const activeLayer = () => map.activeClickLayer?.layerInfo.id;
        const before = await pixels();
        view.highlightImpactSite();
        const sitePixels = await pixels();
        if (sitePixels <= before + 20) throw new Error('The development-site result did not visibly highlight its separate layer.');
        if (activeLayer() !== IMPACT_ROADS) throw new Error('Highlighting the site changed the pointer-picking layer.');
        if (JSON.stringify(map.camera.saveState()) !== camera) throw new Error('Selecting the site moved the camera.');
        view.highlightSkyImpact(map.getFeatureIds('table_osm_roads')[0]);
        const after = await pixels();
        if (after <= before + 50) throw new Error(`Selected road was not visibly highlighted: ${before} → ${after} green pixels.`);
        if (JSON.stringify(map.camera.saveState()) !== camera) throw new Error('Selecting a road moved the camera.');
        if (activeLayer() !== IMPACT_ROADS) throw new Error('The road layer must enable render highlights.');
        view.showSkyImpact(undefined, [], 'existing', false);
        if (activeLayer() !== IMPACT_CONTEXT) throw new Error('Returning to view impact did not restore building picking.');
        return { status: 'passed', checks: ['visible development-site highlight without changing picking', 'visible road highlight pixels', 'unchanged camera', 'restored building picking'], highlightedPixels: after, sitePixels };
    } finally {
        readback?.destroy();
        map.destroy();
        canvas.remove();
    }
}

test('urbane road highlight', gpuCase(runWebGpuCases));
