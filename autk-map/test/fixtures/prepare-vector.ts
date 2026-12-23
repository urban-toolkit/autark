import { vi } from 'vitest';
import type { LayerType } from '@urban-toolkit/autk-core';
import type { FeatureCollection, Geometry } from 'geojson';
import { AutkMap } from '../../src/map';
import type { LayerData, LayerRenderInfo } from '../../src/types-layers';

// Capture the geometry passed to the renderer without creating a GPU device.
export function prepare(input: FeatureCollection<Geometry | null>, type?: LayerType, sourceCrs?: string, crs = 'EPSG:3395') {
  const map = Object.create(AutkMap.prototype);
  map._workspaceCrs = crs;
  map._layerManager = { origin: [0, 0], hasOrigin: true };
  map._ui = { refreshLayerList: vi.fn() };
  map.defaultColorMap = () => ({});
  map.createLayer = vi.fn();
  map.loadCollection('test', { collection: input, type, sourceCrs });
  const [info, style, data] = map.createLayer.mock.calls[0];
  return { type: info.typeLayer, style: style as LayerRenderInfo, data: data as LayerData };
}
