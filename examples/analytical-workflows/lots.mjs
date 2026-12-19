import { FeatureIndex } from '@urban-toolkit/autk-core';

// Synthetic lots in a local meter grid. The plot will omit F and reverse the order.
export function makeLots() {
  const rows = [
    ['A', 2500, 35], ['B', 8000, 72], ['C', 3000, 54],
    ['D', 5000, 85], ['E', 1200, 20], ['F', 4200, 44],
  ];
  const lots = {
    type: 'FeatureCollection',
    features: rows.map(([id, area, height], i) => {
      const x = (i % 3) * 100, y = i < 3 ? 100 : 0;
      const w = 85, h = area / w;
      return {
        type: 'Feature', id, properties: { lot: id, area, height, compute: { score: 0.4, sun: 3 } },
        geometry: { type: 'Polygon', coordinates: [[
          [x, y], [x + w, y], [x + w, y + h], [x, y + h], [x, y],
        ]] },
      };
    }),
  };
  new FeatureIndex(lots); // Assign IDs once, before creating any views.
  return lots;
}

export const sampleOf = lots => ({ ...lots, features: lots.features.slice(0, 5).reverse() });
export const preset = { area: [2000, 5000], height: [30, 60] };
export const keys = features => features.map(feature => feature.id).sort();
