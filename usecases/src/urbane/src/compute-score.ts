import type { Feature, FeatureCollection, GeoJsonProperties, Geometry } from 'geojson';

import { ComputeGpgpu } from '@urban-toolkit/autk-compute';
import { applyCollectionChanges, ensureAutkIds, type PropertyEdit } from '@urban-toolkit/autk-core';
import scoreShader from './shaders/score.wgsl?raw';

import { countField, indicatorFields, SKY_EXPOSURE_FIELD } from './config';
export { ROAD_SKY_VIEW_FIELD, SCORE_FIELD, SKY_EXPOSURE_FIELD } from './config';
export const DEFAULT_INVERTED_FIELDS = new Set(['sjoin.count.arrest', 'sjoin.count.noise']);
const SKY_EXPOSURE_RAW_KEY = 'table_osm_roads.compute.skyViewFactor';
const SKY_EXPOSURE_NORM_RAW_KEY = 'table_osm_roads.compute.skyViewFactor_norm';

type UrbaneFeature = Feature<Geometry, GeoJsonProperties>;

type UrbaneFeatureCollection = FeatureCollection<Geometry, GeoJsonProperties>;

type UrbaneProperties = GeoJsonProperties & {
  sjoin?: {
    count?: Record<string, number>;
    avg?: Record<string, number>;
  };
};

function getProperties(feature: UrbaneFeature): UrbaneProperties {
  return (feature.properties ??= {}) as UrbaneProperties;
}

/** Give the joined DB fields short names that the charts and score can share. */
export function decorateSkyExposureFields(geojson: UrbaneFeatureCollection): UrbaneFeatureCollection {
  for (const feature of geojson.features) {
    const properties = getProperties(feature);
    const sjoin = (properties.sjoin ??= {});
    const avg = (sjoin.avg ??= {});
    if (avg.skyExposure == null) {
      avg.skyExposure = avg[SKY_EXPOSURE_RAW_KEY] ?? 0;
    }
    if (avg.skyExposure_norm == null) {
      avg.skyExposure_norm = avg[SKY_EXPOSURE_NORM_RAW_KEY] ?? 0;
    }
  }

  return geojson;
}

// Fill in missing IDs and sky exposure fields on a copy so the displayed data stays intact.
function scoreSource(collection: UrbaneFeatureCollection): UrbaneFeatureCollection {
  // Subsequent weight changes already have both aliases and an identified population.
  if (
    collection.features.every(
      (feature) =>
        Object.prototype.hasOwnProperty.call(feature, 'autkId') &&
        feature.properties?.sjoin?.avg?.skyExposure != null &&
        feature.properties.sjoin.avg.skyExposure_norm != null,
    )
  )
    return collection;

  const source = {
    ...collection,
    features: collection.features.map((feature) => {
      const join = feature.properties?.sjoin;
      return { ...feature, properties: { ...feature.properties, sjoin: { ...join, avg: { ...join?.avg } } } };
    }),
  };
  ensureAutkIds(source);
  return decorateSkyExposureFields(source);
}

/**
 * Calculate a weighted score for one population (neighborhoods or buildings).
 * Each row holds one value per indicator. The weights are shared by every row.
 */
export async function computeScore(
  geojson: UrbaneFeatureCollection,
  datasets: string[],
  weights: number[],
  skyExposureWeight: number,
  csvIndicators: readonly { id: string; weight: number }[] = [],
  activeFields?: readonly string[],
  invertedFields: ReadonlySet<string> = DEFAULT_INVERTED_FIELDS,
): Promise<FeatureCollection> {
  const scoreWeights = [...weights, skyExposureWeight, ...csvIndicators.map((indicator) => indicator.weight)];
  if (weights.length !== datasets.length || scoreWeights.some((weight) => !Number.isFinite(weight) || weight < 0)) {
    throw new Error('Provide one finite, non-negative weight per dataset and for sky exposure.');
  }
  const source = scoreSource(geojson);

  // Keep the same order for labels, values and weights, even when an axis is disabled.
  const scoreFields = indicatorFields(datasets, csvIndicators).map((input) => input.field);
  const activeWeights = scoreWeights.map((weight, index) =>
    !activeFields || activeFields.includes(scoreFields[index]) ? weight : 0,
  );
  const features = prepareScoreRows(source, datasets, csvIndicators, invertedFields);

  // ComputeGpgpu binds each feature's scoreInputs to vals in shaders/score.wgsl.
  const result = await new ComputeGpgpu().run({
    collection: { ...source, features },
    variableMapping: { vals: 'scoreInputs' },
    attributeArrays: { vals: scoreFields.length },
    uniformArrays: { weights: activeWeights },
    resultField: 'score',
    wgslBody: scoreShader,
  });

  return attachScores(source, result);
}

function prepareScoreRows(
  source: UrbaneFeatureCollection,
  datasets: readonly string[],
  csvIndicators: readonly { id: string }[],
  invertedFields: ReadonlySet<string>,
) {
  // For an inverted indicator, a smaller observation should contribute more to the score.
  const orientedValue = (field: string, value: number) => (invertedFields.has(field) ? 1 - value : value);

  // Keep scratch inputs and any previous score out of the returned measurements.
  return source.features.map((feature) => {
    const properties = getProperties(feature);
    const values = datasets.map((dataset) =>
      orientedValue(countField(dataset), properties.sjoin?.count?.[`${dataset}_norm`] ?? 0),
    );
    values.push(orientedValue(SKY_EXPOSURE_FIELD, properties?.sjoin?.avg?.skyExposure_norm ?? 0));

    // CSV values were normalized and inverted for this population in applyCsvIndicators.
    for (const indicator of csvIndicators) {
      const normalized = properties.csvNormalized as Record<string, number> | undefined;
      values.push(normalized?.[indicator.id] ?? 0);
    }
    return { ...feature, properties: { scoreInputs: values } };
  });
}

function scoreValue(feature: Feature): number {
  const value = feature.properties?.compute?.score;
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error('Missing or invalid computed score.');
  return value;
}

/** Carry back only the measured score, using the session identity of each result. */
export function scoreEdits(result: FeatureCollection): PropertyEdit[] {
  return result.features.map((feature) => ({
    op: 'set',
    id: Reflect.get(feature, 'autkId'),
    path: ['compute', 'score'],
    value: scoreValue(feature),
  }));
}

/** Copy only changed scores so earlier snapshots and unrelated properties stay intact. */
function attachScores(source: FeatureCollection, result: FeatureCollection): FeatureCollection {
  if (result.features.length !== source.features.length) throw new Error('Incomplete score results.');
  // Compute validates the input IDs and normally returns one result in input order.
  // Use Core's full target validation and alignment if that order changes.
  if (result.features.some((row, i) => Reflect.get(row, 'autkId') !== Reflect.get(source.features[i], 'autkId'))) {
    return applyCollectionChanges(source, scoreEdits(result)).collection;
  }
  let scored = source;
  result.features.forEach((row, i) => {
    const value = scoreValue(row);
    const feature = source.features[i];
    const properties = feature.properties;
    if (
      properties &&
      'compute' in properties &&
      (!properties.compute || typeof properties.compute !== 'object' || Array.isArray(properties.compute))
    ) {
      throw new TypeError('Cannot store a score under a non-object compute property.');
    }
    if (properties?.compute?.score === value) return;
    if (scored === source) scored = { ...source, features: source.features.slice() };
    scored.features[i] = {
      ...feature,
      properties: {
        ...properties,
        compute: { ...properties?.compute, score: value },
      },
    };
  });
  return scored;
}
