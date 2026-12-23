import type { FeatureCollection, Geometry } from 'geojson';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ColorMapInterpolator } from '@urban-toolkit/autk-core';
import { AutkMap } from '../../../../src/map';
import { LayerManager } from '../../../../src/layer-manager';
import { RasterLayer } from '../../../../src/layer-raster';
import { Triangles2DLayer } from '../../../../src/layer-triangles2D';

const square: FeatureCollection = {
    type: 'FeatureCollection',
    features: [
        {
            id: 'f1',
            type: 'Feature',
            properties: { value: 10 },
            geometry: {
                type: 'Polygon',
                coordinates: [[[0, 0], [10, 0], [10, 10], [0, 10], [0, 0]]],
            },
        },
        {
            id: 'f2',
            type: 'Feature',
            properties: { value: 20 },
            geometry: {
                type: 'Polygon',
                coordinates: [[[20, 0], [30, 0], [30, 10], [20, 10], [20, 0]]],
            },
        },
    ],
};

function makeMap() {
    const layerManager = new LayerManager();
    const map: AutkMap = Object.assign(Object.create(AutkMap.prototype), {
        _layerManager: layerManager,
        _workspaceCrs: 'EPSG:3857',
        _renderer: {},
        _ui: {
            refreshLayerList: vi.fn(),
            refreshLegend: vi.fn(),
            setAttribution: vi.fn(),
            handleLayerRemoved: vi.fn(),
        },
        _picking: {
            clearHover: vi.fn(),
            invalidatePickCache: vi.fn(),
        },
        _terrainCredits: [],
        requestRender: vi.fn(),
        refreshAttribution: vi.fn(),
    });

    vi.spyOn(Triangles2DLayer.prototype, 'createPipeline').mockImplementation(() => {});
    vi.spyOn(Triangles2DLayer.prototype, 'destroy').mockImplementation(() => {});
    vi.spyOn(RasterLayer.prototype, 'createPipeline').mockImplementation(() => {});
    vi.spyOn(RasterLayer.prototype, 'destroy').mockImplementation(() => {});
    return { map, layerManager };
}

afterEach(() => {
    vi.restoreAllMocks();
});

describe('AutkMap mutation error contracts and state preservation (R10)', () => {
    it('throws on invalid loadCollection inputs and rolls back origin and layer state', () => {
        const { map, layerManager } = makeMap();
        vi.spyOn(console, 'error').mockImplementation(() => {});

        expect(() => map.loadCollection('empty', { collection: { type: 'FeatureCollection', features: [] } }))
            .toThrow(/cannot infer layer type/i);
        expect(layerManager.hasOrigin).toBe(false);
        expect(layerManager.layers).toHaveLength(0);

        const mixed: FeatureCollection<Geometry> = {
            type: 'FeatureCollection',
            features: [
                { type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: [0, 0] } },
                { type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [[[0, 0], [1, 0], [1, 1], [0, 0]]] } },
            ],
        };
        expect(() => map.loadCollection('mixed', { collection: mixed }))
            .toThrow(/mixed geometry families/i);
        expect(layerManager.hasOrigin).toBe(false);

        const collapsed: FeatureCollection = { type: 'FeatureCollection', features: [{
            type: 'Feature', properties: {},
            geometry: { type: 'Polygon', coordinates: [[[0, 0], [1, 0], [2, 0], [0, 0]]] },
        }] };
        expect(() => map.loadCollection('collapsed', { collection: collapsed })).toThrow(/empty polygons mesh/);
        expect(layerManager.hasOrigin).toBe(false);
        expect(layerManager.layers).toHaveLength(0);

        expect(() => map.loadCollection('tiles-id', { collection: square, type: 'tiles' }))
            .toThrow(/loadTiles\(\)/);
        expect(() => map.loadCollection('unknown-type', { collection: square, type: 'invalid' as any }))
            .toThrow(/unknown layer type/i);
        expect(() => map.loadCollection('bad-raster', { collection: square, type: 'raster' }))
            .toThrow(/band path string/i);
        expect(layerManager.hasOrigin).toBe(false);

        // Failed initial thematic load (duplicate feature ids) rolls back both layer and origin.
        const duplicateIds: FeatureCollection = {
            type: 'FeatureCollection',
            features: [
                { ...square.features[0], id: 'dup', ...{ autkId: 95 } },
                { ...square.features[1], id: 'dup', ...{ autkId: 95 } },
            ],
        };
        expect(() => map.loadCollection('dup-layer', { collection: duplicateIds, type: 'polygons', property: 'properties.value' }))
            .toThrow(/duplicate autkId/i);
        expect(layerManager.searchByLayerId('dup-layer')).toBeNull();
        expect(layerManager.hasOrigin).toBe(false);

        // Valid load succeeds; duplicate layer id throws without replacing the existing layer.
        map.loadCollection('parks', { collection: square, type: 'polygons' });
        const original = layerManager.searchByLayerId('parks');
        expect(original).toBeInstanceOf(Triangles2DLayer);
        expect(() => map.loadCollection('parks', { collection: square, type: 'polygons' }))
            .toThrow(/already exists/i);
        expect(layerManager.searchByLayerId('parks')).toBe(original);
    });

    it('throws on invalid updateThematic calls while preserving existing thematic values', () => {
        const { map, layerManager } = makeMap();
        map.loadCollection('parks', { collection: square, type: 'polygons', property: 'properties.value' });
        const layer = layerManager.searchByLayerId('parks') as Triangles2DLayer;
        const domainBefore = layer.layerRenderInfo.colormap.computedDomain;

        expect(() => map.updateThematic('missing', { collection: square, property: 'properties.value' }))
            .toThrow(/Layer "missing" not found/);

        expect(() => map.updateThematic('parks', { collection: { type: 'FeatureCollection', features: [] }, property: 'properties.value' }))
            .toThrow(/empty collection/i);

        const missingIdCollection: FeatureCollection = {
            type: 'FeatureCollection',
            features: [{ ...square.features[0], id: 'f1' }],
        };
        expect(() => map.updateThematic('parks', { collection: missingIdCollection, property: 'properties.value' }))
            .toThrow(/missing thematic value for autkId/i);

        const duplicateIdCollection: FeatureCollection = {
            type: 'FeatureCollection',
            features: [
                { ...square.features[0], id: 'f1', ...{ autkId: 91 } },
                { ...square.features[1], id: 'f1', ...{ autkId: 91 } },
            ],
        };
        expect(() => map.updateThematic('parks', { collection: duplicateIdCollection, property: 'properties.value' }))
            .toThrow(/duplicate autkId/i);

        const anonymous = square.features.map(({ type, properties, geometry, id }) => ({ type, properties, geometry, id }));
        expect(() => map.updateThematic('parks', { collection: { ...square, features: anonymous }, property: 'properties.value' }))
            .toThrow(/autkId must be supplied for every row/);
        expect(layer.layerRenderInfo.colormap.computedDomain).toEqual(domainBefore);
    });

    it('throws on invalid updateRaster, updateRenderInfo, and updateColorMap targets', () => {
        const { map, layerManager } = makeMap();
        map.loadCollection('parks', { collection: square, type: 'polygons' });

        expect(() => map.updateRaster('missing', { collection: square, property: 'band_1' }))
            .toThrow(/Layer "missing" not found/);
        expect(() => map.updateRaster('parks', { collection: square, property: 'band_1' }))
            .toThrow(/require a raster layer/i);

        expect(() => map.updateRenderInfo('missing', { opacity: 0.5 }))
            .toThrow(/Layer "missing" not found/);
        expect(() => map.updateColorMap('missing', { colorMap: { interpolator: ColorMapInterpolator.SEQ_BLUES } }))
            .toThrow(/Layer "missing" not found/);

        // Add a raster layer and verify updateThematic rejects raster targets.
        const rasterCollection: FeatureCollection<Geometry | null> = {
            type: 'FeatureCollection',
            bbox: [0, 0, 10, 10],
            features: [{
                type: 'Feature',
                geometry: null,
                properties: {
                    rasterResX: 2,
                    rasterResY: 1,
                    band_1: [1, 2],
                },
            }],
        };
        map.loadCollection('dem', { collection: rasterCollection, type: 'raster', property: 'band_1' });
        expect(layerManager.searchByLayerId('dem')).toBeInstanceOf(RasterLayer);
        expect(() => map.updateThematic('dem', { collection: square, property: 'properties.value' }))
            .toThrow(/not supported for raster layers/i);
        expect(() => map.updateRaster('dem', { collection: { type: 'FeatureCollection', features: [] }, property: 'band_1' }))
            .toThrow(/empty/i);
    });

    it('keeps removeLayer on an unknown id as a silent idempotent no-op', () => {
        const { map, layerManager } = makeMap();
        map.loadCollection('parks', { collection: square, type: 'polygons' });

        expect(() => map.removeLayer('does-not-exist')).not.toThrow();
        expect(layerManager.layers).toHaveLength(1);

        map.removeLayer('parks');
        expect(layerManager.layers).toHaveLength(0);
        expect(() => map.removeLayer('parks')).not.toThrow();
    });
});
