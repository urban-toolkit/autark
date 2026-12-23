import type { FeatureCollection } from 'geojson';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AutkMap } from '../../../../src/map';

// Invoke the real layer-creation boundary without initializing DOM/WebGPU state.
function mapWithoutGpu() {
    const map = Object.create(AutkMap.prototype) as any;
    map._layerManager = { origin: [0, 0] };
    map.defaultColorMap = vi.fn(() => ({}));
    map.createLayer = vi.fn();
    return map;
}

describe('a polygon layer that cannot be built', () => {
    afterEach(() => vi.restoreAllMocks());

    it('says which layer, how many features it had, and what to check', () => {
        const map = mapWithoutGpu();
        const empty: FeatureCollection = { type: 'FeatureCollection', features: [] };

        let message = '';
        try {
            map.createPolygonsLayer('parks', empty, 'polygons');
        } catch (error) {
            message = (error as Error).message;
        }

        expect(map.createLayer).not.toHaveBeenCalled();
        expect(message).toContain('Layer "parks"');
        expect(message).toContain('0 feature(s)');
        expect(message).toContain('clipped to nothing by the workspace extent');
    });

    it('names the layer for features that are not polygonal', () => {
        vi.spyOn(console, 'warn').mockImplementation(() => {});
        const map = mapWithoutGpu();
        const points: FeatureCollection = {
            type: 'FeatureCollection',
            features: [{ type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: [0, 0] } }],
        };

        expect(() => map.createPolygonsLayer('stops', points, 'polygons'))
            .toThrow(/Layer "stops".*1 feature\(s\)/);
        expect(map.createLayer).not.toHaveBeenCalled();
    });
});
