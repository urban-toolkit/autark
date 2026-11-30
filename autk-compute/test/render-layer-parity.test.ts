import type { FeatureCollection } from 'geojson';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TriangulatorPolylines } from '@urban-toolkit/autk-core';
import { AutkMap } from '../../autk-map/src/map';
import type { LayerData, LayerRenderInfo } from '../../autk-map/src/types-layers';
import { ComputeRender } from '../src/compute-render';
import type { RenderLayer } from '../src/api';

afterEach(() => vi.restoreAllMocks());

/** Exercises the map's real collection loader without allocating a canvas or GPU. */
function prepareBoth(collection: FeatureCollection, type: RenderLayer['type']) {
    const map = Object.create(AutkMap.prototype) as any;
    map._layerManager = { origin: [0, 0], hasOrigin: true };
    map._ui = { refreshLayerList: vi.fn() };
    map.defaultColorMap = vi.fn(() => ({}));
    map.createLayer = vi.fn();
    map.loadCollection('layer', { collection, type });
    const compute = new ComputeRender()['triangulateLayer']({ id: 'layer', type, collection }, [0, 0], 0)!;
    return {
        style: map.createLayer.mock.calls[0][1] as LayerRenderInfo,
        data: map.createLayer.mock.calls[0][2] as LayerData,
        compute,
    };
}

describe('map and compute default geometry agreement', () => {
    it.each(['polygons', 'surface', 'water', 'parks'] as const)('uses identical %s fill geometry', type => {
        const { data, compute } = prepareBoth({ type: 'FeatureCollection', features: [
            { type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [[[0, 0], [10, 0], [12, 5], [10, 10], [0, 10], [0, 0]]] } },
        ] }, type);
        expect(compute.geometries).toEqual(data.geometry);
        expect(compute.geometries.length).toBeGreaterThan(0);
    });

    it('uses the same per-feature OSM road widths, including normalized and unknown highway tags', () => {
        const tags = ['motorway', 'residential', 'unknown', undefined, ['trunk'], 'primary;secondary'];
        const collection: FeatureCollection = { type: 'FeatureCollection', features: tags.map((highway, i) => ({
            type: 'Feature', id: `road-${i}`, properties: { highway },
            geometry: { type: 'LineString', coordinates: [[0, i * 100], [100, i * 100]] },
        })) };
        const { style, data, compute } = prepareBoth(collection, 'roads');
        expect(style.polylinesWidthByComponent).toEqual(new Float32Array([20, 7, 7, 7, 16, 12]));
        expect(data.polylineAttributes!.length).toBeGreaterThan(0);
        for (const [componentIndex, component] of data.components.entries()) {
            const geometry = compute.geometries.find(g => g.featureIndex === component.featureIndex)!;
            const ys = Array.from(geometry.position).filter((_value, i) => i % 2 === 1);
            expect(Math.max(...ys) - Math.min(...ys)).toBe(style.polylinesWidthByComponent![componentIndex]);
        }
    });

    it('uses the map default polyline width rather than the legacy triangulator offset', () => {
        // A render request must not depend on mutable legacy triangulator defaults.
        const offset = TriangulatorPolylines.offset;
        try {
            TriangulatorPolylines.offset = 99;
            const { style, compute } = prepareBoth({ type: 'FeatureCollection', features: [
                { type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: [[0, 0], [100, 0]] } },
            ] }, 'polylines');
            expect(style.polylinesWidth).toBe(12);
            const ys = Array.from(compute.geometries[0].position).filter((_value, i) => i % 2 === 1);
            expect(Math.max(...ys) - Math.min(...ys)).toBe(style.polylinesWidth);
        } finally {
            TriangulatorPolylines.offset = offset;
        }
    });

    it('uses identical building geometry and skips missing heights with both default configurations', () => {
        const ring = [[0, 0], [10, 0], [10, 10], [0, 10], [0, 0]];
        const random = vi.spyOn(Math, 'random');
        const warning = vi.spyOn(console, 'warn').mockImplementation(() => {});
        const { data, compute } = prepareBoth({ type: 'FeatureCollection', features: [
            { type: 'Feature', properties: { height: 20, min_height: 3 }, geometry: { type: 'Polygon', coordinates: [ring] } },
            { type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [ring] } },
        ] }, 'buildings');
        expect(compute.geometries).toEqual(data.geometry);
        expect(compute.geometries.length).toBeGreaterThan(0);
        expect(compute.geometries.every(g => g.featureIndex === 0)).toBe(true);
        const heights = compute.geometries.flatMap(g => Array.from(g.position).filter((_value, i) => i % 3 === 2));
        expect(Math.min(...heights)).toBe(3);
        expect(Math.max(...heights)).toBe(20);
        expect(random).not.toHaveBeenCalled();
        expect(warning).toHaveBeenCalled();
    });
});
