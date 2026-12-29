import type { LayerType } from '@urban-toolkit/autk-core';

/** Each variant loads its own prepared dataset under its own layer id. */
export const datasets: Record<string, { file: string; layer: string; label: string; type?: LayerType; tune: 'none' | 'width' | 'size' }> = {
    polygons: { file: 'mnt_neighs_proj.geojson', layer: 'neighborhoods', label: 'Neighborhood polygons', tune: 'none' },
    lines: { file: 'mnt_neigh_boundaries.geojson', layer: 'neighborhood-boundaries', label: 'Neighborhood boundaries', type: 'polylines', tune: 'width' },
    points: { file: 'mnt_neigh_centers.geojson', layer: 'neighborhood-centers', label: 'Neighborhood centers', type: 'points', tune: 'size' },
};
