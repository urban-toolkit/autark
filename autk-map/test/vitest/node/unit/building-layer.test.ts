import type { FeatureCollection } from 'geojson';
import { describe, expect, it, vi } from 'vitest';
import { AutkMap } from '../../../../src/map';
import { ColorMapDomainStrategy, ColorMapInterpolator } from '@urban-toolkit/autk-core';
import type { LayerData } from '../../../../src/types-layers';

// Invoke the real layer-creation boundary without initializing DOM/WebGPU state.
describe('multipart building mesh integration', () => {
  it('matches reordered thematic results by autkId even when GeoJSON IDs conflict', () => {
    const map = Object.create(AutkMap.prototype) as any;
    const layer = {
      layerInfo: { typeLayer: 'buildings' },
      components: [{ autkId: 712, featureId: 'a' }, { autkId: 0, featureId: 'b' }],
      layerRenderInfo: { colormap: { config: {
        interpolator: ColorMapInterpolator.SEQ_VIRIDIS,
        domainSpec: { type: ColorMapDomainStrategy.MIN_MAX },
      } } },
      loadThematic: vi.fn(() => true),
      updateLayerRenderInfo: vi.fn(),
      makeLayerDataDirty: vi.fn(),
    };
    map._layerManager = { searchByLayerId: () => layer };
    map._ui = { refreshLegend: vi.fn() };
    map.updateThematic('buildings', { property: 'properties.sjoin.count.points', collection: {
      type: 'FeatureCollection', features: [
        { type: 'Feature', id: 'a', ...{ autkId: 0 }, geometry: null, properties: { sjoin: { count: { points: 5 } } } },
        { type: 'Feature', id: 'b', ...{ autkId: 712 }, geometry: null, properties: { sjoin: { count: { points: 8 } } } },
      ],
    } });
    expect(layer.loadThematic).toHaveBeenCalledWith([{ value: 8, valid: 1 }, { value: 5, valid: 1 }]);
  });

  it('creates one thematic component per building, not per part', () => {
    const map = Object.create(AutkMap.prototype) as any;
    map._layerManager = { origin: [0, 0] };
    map.defaultColorMap = vi.fn(() => ({}));
    map.createLayer = vi.fn();
    map.applyThematic = vi.fn();
    const collection: FeatureCollection = {
      type: 'FeatureCollection',
      features: [{ type: 'Feature', id: 'building-a',
        geometry: { type: 'GeometryCollection', geometries: [
          { type: 'Polygon', coordinates: [[[0, 0], [2, 0], [2, 2], [0, 2], [0, 0]]] },
          { type: 'Polygon', coordinates: [[[3, 0], [5, 0], [5, 2], [3, 2], [3, 0]]] },
        ] }, properties: { height: 12, parts: [{ geometryIndex: 1, height: 25 }] },
      }],
    };
    map.createBuildingsLayer('buildings', collection, 'properties.sjoin.count.points');
    expect(map.createLayer).toHaveBeenCalledOnce();
    const data = map.createLayer.mock.calls[0][2] as LayerData;
    expect(data.components).toHaveLength(1);
    expect(data.components[0].featureId).toBe('building-a');
    expect(data.thematic).toHaveLength(1);
    expect(data.packed).toBe(true);
    expect(data.geometry).toHaveLength(1);
    expect(data.components[0]).toMatchObject({ autkId: Reflect.get(collection.features[0], 'autkId'), nPoints: 40, nTriangles: 20 });
    expect(data.geometry[0].indices).toHaveLength(60);
    expect(map.applyThematic).toHaveBeenCalledWith('buildings', { collection, property: 'properties.sjoin.count.points' }, true);
  });
});
