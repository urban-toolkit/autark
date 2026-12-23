import { expect, test } from 'vitest';
import { mapCase } from '../../../fixtures/map-scene';

// At the UTM central meridian the false easting is 500 km. Web Mercator
// has an analytic solution at 45 degrees, independent of Core's transforms.
const radius = 6378137;
for (const { crs, longitude, latitude, x, y } of [
    { crs: 'EPSG:3857', longitude: -90, latitude: 45, x: -Math.PI * radius / 2, y: radius * Math.asinh(1) },
    { crs: 'EPSG:32618', longitude: -75, latitude: 0, x: 500000, y: 0 },
    { crs: 'EPSG:32723', longitude: -45, latitude: 0, x: 500000, y: 10000000 },
]) {
    test(crs + ' aligns a geographic feature with the camera and picking buffer', mapCase(async ({ map, pixels, layer, host }) => {
        const center = { longitude, latitude };
        map.setView({ center, zoom: 16 });
        expect(map.layerManager.origin[0]).toBeCloseTo(x, 4);
        expect(map.layerManager.origin[1]).toBeCloseTo(y, 4);
        const coordinates = [longitude, latitude];
        map.loadCollection('origin', {
            sourceCrs: 'EPSG:4326', type: 'points',
            collection: { type: 'FeatureCollection', features: [{
                type: 'Feature', geometry: { type: 'Point', coordinates }, properties: {},
            }] },
        });
        map.updateRenderInfo('origin', { pointSize: 5 });
        host.style.transform = 'scale(0.5)';
        for (const projection of ['perspective', 'orthographic'] as const) {
            map.setView({ center: { longitude: longitude + 0.0004, latitude }, zoom: 16, projection });
            map.camera.update();
            const screen = map.lonLatToScreen(longitude, latitude)!;
            expect(screen[0]).toBeLessThan(32);
            expect(screen[1]).toBeCloseTo(32, 2);
            const back = map.screenToLonLat(...screen)!;
            expect(back[0]).toBeCloseTo(longitude, 7);
            expect(back[1]).toBeCloseTo(latitude, 7);
            const ids = await pixels([], layer('origin'), [], map.camera);
            const offset = Math.floor(screen[1] * 2) * 128 + Math.floor(screen[0] * 2);
            expect(ids[4 * offset], projection).toBe(1);
            expect(ids[4 * (64 * 128 + 64)]).toBe(0);
        }
        expect(coordinates).toEqual([longitude, latitude]);
    }, { crs }));
}
