export type UrbaneLevel = 'neighborhoods' | 'active_buildings';
export const DATASETS = ['arrest', 'new_building', 'noise', 'restaurants', 'school', 'subway', 'tree'];
export const DEFAULT_SKY_WEIGHT = 1 / (DATASETS.length + 1);
export const DEFAULT_WEIGHTS = DATASETS.map(() => DEFAULT_SKY_WEIGHT);
export const DEFAULT_DISTANCE = 300;

// Exact boundary=administrative names in the completed local PBF.
export const MANHATTAN_AREA = { geocodeArea: 'New York', areas: ['Manhattan'] };
export const MANHATTAN_PBF = 'mnt-administrative-geocode-coastlines.osm.pbf';
