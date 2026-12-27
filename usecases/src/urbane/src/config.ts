import type { LayerType } from '@urban-toolkit/autk-core';
import type { LoadingPhase } from '@urban-toolkit/autk-db';
import type { CsvIndicator } from './data';

// Data sources, distance units and initial weights for Manhattan.
export type UrbaneLevel = 'neighborhoods' | 'active_buildings';
export const PICK_ACTION = 'Tap or double-click';
export const DATASETS = ['arrest', 'new_building', 'noise', 'restaurants', 'school', 'subway', 'tree'];
export const DEFAULT_SKY_WEIGHT = 1 / (DATASETS.length + 1);
export const DEFAULT_WEIGHTS = DATASETS.map(() => DEFAULT_SKY_WEIGHT);
// Score and view radii use projected workspace units. The default workspace is EPSG:3395.
export const SCORE_RADIUS_MAP_UNITS = 300;
export const VIEW_RANGE_MAP_UNITS = 1500;
// Road lengths and sky sample membership use Manhattan's local UTM projection.
export const METRIC_CRS = 'EPSG:32618';
export const ROAD_IMPACT_RADIUS_METERS = 300;

// Exact boundary=administrative names in the completed local PBF.
export const MANHATTAN_AREA = { geocodeArea: 'New York', areas: ['Manhattan'] };
export const MANHATTAN_PBF = 'mnt-administrative-geocode-coastlines.osm.pbf';

// The local PBF path skips the Overpass request and reports one step per layer.
export const OSM_LAYERS = ['surface', 'parks', 'water', 'roads', 'buildings'] as const satisfies readonly LayerType[];
export const PBF_STEPS = {
  'downloading-osm-data': 'Downloading the Manhattan map…',
  'processing-osm-data': 'Reading streets and buildings…',
  'processing-boundaries': 'Finding the Manhattan boundary…',
  'clipping-layers': 'Trimming layers to Manhattan…',
} satisfies Record<Exclude<LoadingPhase, 'querying-osm-server' | 'loading-layer'>, string>;

export const STARTUP = {
  database: 'Initializing spatial database…',
  neighborhoods: 'Loading neighborhoods…',
  buildings: 'Matching buildings to neighborhoods…',
  exposure: 'Computing road sky exposure…',
  join: 'Joining sky exposure to neighborhoods…',
  scores: 'Computing neighborhood scores…',
  views: 'Initializing map and charts…',
};

// Shared property paths and display order for the map, charts and scoring pipeline.
export const SCORE_FIELD = 'compute.score';
export const SKY_EXPOSURE_FIELD = 'sjoin.avg.skyExposure';
export const ROAD_SKY_VIEW_FIELD = 'compute.skyViewFactor';

export function countField(dataset: string) {
  return `sjoin.count.${dataset}`;
}

/** Keep the same order in the weight controls, chart columns and GPU input arrays. */
export function indicatorFields(datasets: readonly string[], uploaded: readonly { id: string; label?: string }[] = []) {
  return [
    ...datasets.map((dataset) => ({ field: countField(dataset), label: dataset.replace(/_/g, ' ') })),
    { field: SKY_EXPOSURE_FIELD, label: 'Sky exposure' },
    ...uploaded.map(({ id, label }) => ({ field: `csv.${id}`, label: label ?? id })),
  ];
}

// Translate the controls into validated scoring inputs.
export interface ScoreSettings {
  weights: number[];
  skyExposureWeight: number;
  invertedFields: Set<string>;
  uploadedIndicators: readonly CsvIndicator[];
}

export function scoreDirections(datasets: string[], settings: ScoreSettings) {
  return [
    ...indicatorFields(datasets).map((input) => settings.invertedFields.has(input.field)),
    ...settings.uploadedIndicators.map((input) => input.lowerIsBetter),
  ];
}

/**
 * The sliders supply one flat list. Keep built-in weights and uploaded indicators separate
 * so a user can add a CSV without changing the meaning of an existing slider.
 */
export function prepareWeights(
  datasets: string[],
  uploaded: readonly CsvIndicator[],
  newWeights: number[],
  directions: boolean[],
) {
  if (newWeights.length !== datasets.length + 1 + uploaded.length || directions.length !== newWeights.length) {
    throw new Error('Provide a weight and direction for each dataset, sky exposure, and imported indicator.');
  }
  if (
    newWeights.some((weight) => !Number.isFinite(weight) || weight < 0) ||
    newWeights.reduce((sum, weight) => sum + weight, 0) > 1.000001
  ) {
    throw new Error('Weights must be finite, non-negative, and total at most 1.');
  }
  const weights = newWeights.slice(0, datasets.length);
  const skyWeight = newWeights[datasets.length];
  const builtInFields = indicatorFields(datasets).map((input) => input.field);
  const invertedFields = new Set(builtInFields.filter((_, index) => directions[index]));
  const updated = uploaded.map((indicator, index) => ({
    ...indicator,
    weight: newWeights[builtInFields.length + index],
    lowerIsBetter: directions[builtInFields.length + index],
  }));

  return { weights, skyExposureWeight: skyWeight, invertedFields, uploadedIndicators: updated };
}
