import type { FeatureCollection } from 'geojson';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AutkMap } from '../../../../src/map';

// Only the check itself runs: no DOM or WebGPU state is needed for it.
function mapWithBounds(workspaceCrs: string, bounds: [number, number, number, number] | undefined) {
    const map = Object.create(AutkMap.prototype) as any;
    map._workspaceCrs = workspaceCrs;
    map._layerManager = { bounds };
    return map;
}

const manhattanDegrees: [number, number, number, number] = [-74.05, 40.68, -73.9, 40.88];
const manhattanMeters: [number, number, number, number] = [-8243000, 4939000, -8226000, 4968000];

describe('longitude/latitude data loaded without sourceCrs', () => {
    afterEach(() => vi.restoreAllMocks());

    it('warns on a metric workspace, naming the layer and the fix', () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        mapWithBounds('EPSG:3395', manhattanDegrees).warnIfLonLat('neighborhoods');
        expect(warn).toHaveBeenCalledTimes(1);
        expect(warn.mock.calls[0][0]).toContain('Layer "neighborhoods"');
        expect(warn.mock.calls[0][0]).toContain("sourceCrs: 'EPSG:4326'");
    });

    it.each([
        ['projected coordinates', 'EPSG:3395', manhattanMeters],
        ['a geographic workspace', 'EPSG:4326', manhattanDegrees],
        ['a single point at the origin', 'EPSG:3395', [0, 0, 0, 0] as [number, number, number, number]],
        ['a collection without bounds', 'EPSG:3857', undefined],
    ])('stays silent for %s', (_name, crs, bounds) => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        mapWithBounds(crs, bounds).warnIfLonLat('layer');
        expect(warn).not.toHaveBeenCalled();
    });

    it('is checked by loadCollection only when sourceCrs is omitted', () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        const collection: FeatureCollection = { type: 'FeatureCollection', features: [
            { type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: [-74, 40.7] } },
            { type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: [-73.9, 40.8] } },
        ] };
        const load = (sourceCrs?: string) => {
            const map = Object.create(AutkMap.prototype) as any;
            let bounds: number[] | undefined;
            map._workspaceCrs = 'EPSG:3395';
            map._layerManager = {
                hasOrigin: false,
                get bounds() { return bounds; },
                initializeOrigin: (c: FeatureCollection) => {
                    const xs = c.features.map(f => (f.geometry as any).coordinates[0]);
                    const ys = c.features.map(f => (f.geometry as any).coordinates[1]);
                    bounds = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
                },
                resetOrigin: () => {},
            };
            map.createPointsLayer = vi.fn();
            map.requestRender = vi.fn();
            map.render = vi.fn();
            try { map.loadCollection('stops', { collection, sourceCrs, type: 'points' }); } catch { /* later GPU-only steps */ }
        };
        load('EPSG:4326');
        expect(warn).not.toHaveBeenCalled();
        load();
        expect(warn).toHaveBeenCalledTimes(1);
    });
});
