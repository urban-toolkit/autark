import type { Feature, FeatureCollection, GeoJsonProperties, Geometry } from 'geojson';

import { ComputeGpgpu, ComputeRender } from '@urban-toolkit/autk-compute';
import { applyCollectionChanges, computeOrigin, ensureAutkIds, type PropertyEdit } from '@urban-toolkit/autk-core';
import scoreShader from './shaders/score.wgsl?raw';
import { roadViewpoints } from './roads';

export const ROAD_SKY_SAMPLING = { directions: 1, pitchDeg: 90 } as const;

export const SCORE_FIELD = 'compute.score';
export const ROAD_SKY_VIEW_FIELD = 'compute.skyViewFactor';
export const SKY_EXPOSURE_FIELD = 'sjoin.avg.skyExposure';
export const DEFAULT_INVERTED_FIELDS = new Set(['sjoin.count.arrest', 'sjoin.count.noise']);
const SKY_EXPOSURE_RAW_KEY = 'table_osm_roads.compute.skyViewFactor';
const SKY_EXPOSURE_NORM_RAW_KEY = 'table_osm_roads.compute.skyViewFactor_norm';

type UrbaneFeature = Feature<Geometry, GeoJsonProperties>;

type UrbaneFeatureCollection = FeatureCollection<Geometry, GeoJsonProperties>;

type UrbaneProperties = GeoJsonProperties & {
    compute?: {
        render?: {
            classes?: {
                sky?: number,
            },
        },
        skyViewFactor?: number,
    },
    sjoin?: {
        count?: Record<string, number>,
        avg?: Record<string, number>,
    },
};

function getProperties(feature: UrbaneFeature): UrbaneProperties {
    return (feature.properties ??= {}) as UrbaneProperties;
}

export async function computeRoadSkyView(
    buildings: FeatureCollection,
    roads: FeatureCollection,
    coordinateOrigin: [number, number] = computeOrigin(buildings),
): Promise<FeatureCollection> {
    const roadsWithSkyClasses = await new ComputeRender().run({
        layers: [{
            id: 'table_osm_buildings',
            collection: buildings,
            type: 'buildings',
        }],
        viewpoints: {
            collection: roadViewpoints(roads),
            sampling: ROAD_SKY_SAMPLING,
        },
        aggregation: { type: 'classes', includeBackground: true, backgroundLayerType: 'sky' },
        tileSize: 64,
        coordinateOrigin,
    });

    const samples = new Map(roadsWithSkyClasses.features.map(feature => [feature.id, feature]));
    if (samples.size !== roads.features.length || roadsWithSkyClasses.features.length !== roads.features.length) {
        throw new Error('Road sky exposure returned incomplete or duplicate sample results.');
    }
    return {
        ...roads,
        features: roads.features.map((road: UrbaneFeature, index) => {
            const sample = samples.get(index);
            if (!sample) throw new Error('A road segment is missing its sky-exposure sample.');
            const properties = getProperties(sample);
            const skyViewFactor = properties.compute?.render?.classes?.sky;
            if (typeof skyViewFactor !== 'number' || !Number.isFinite(skyViewFactor) || skyViewFactor < 0 || skyViewFactor > 1) {
                throw new Error('A road segment is missing a valid sky-exposure result.');
            }
            return {
                ...road,
                properties: {
                    ...properties,
                    compute: {
                        ...(properties.compute ?? {}),
                        skyViewFactor,
                    },
                },
            };
        }),
    };
}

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

// Assign missing session IDs and materialize sky aliases without writing into the displayed snapshot.
function scoreSource(collection: UrbaneFeatureCollection): UrbaneFeatureCollection {
    // Subsequent weight changes already have both aliases and an identified population.
    if (collection.features.every(feature => Object.prototype.hasOwnProperty.call(feature, 'autkId')
        && feature.properties?.sjoin?.avg?.skyExposure != null
        && feature.properties.sjoin.avg.skyExposure_norm != null)) return collection;

    const source = { ...collection, features: collection.features.map(feature => {
        const join = feature.properties?.sjoin;
        return { ...feature, properties: { ...feature.properties, sjoin: { ...join, avg: { ...join?.avg } } } };
    }) };
    ensureAutkIds(source);
    return decorateSkyExposureFields(source);
}

function scoreValue(feature: Feature): number {
    const value = feature.properties?.compute?.score;
    if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error('Missing or invalid computed score.');
    return value;
}

/** Carry back only the measured score, using the session identity of each result. */
export function scoreEdits(result: FeatureCollection): PropertyEdit[] {
    return result.features.map(feature => ({
        op: 'set', id: Reflect.get(feature, 'autkId'), path: ['compute', 'score'], value: scoreValue(feature),
    }));
}

export async function computeScore(
    geojson: UrbaneFeatureCollection,
    datasets: string[],
    weights: number[],
    skyExposureWeight: number,
    csvIndicators: readonly { id: string; weight: number }[] = [],
    activeFields?: readonly string[],
    invertedFields: ReadonlySet<string> = DEFAULT_INVERTED_FIELDS,
): Promise<FeatureCollection> {
    if (weights.length !== datasets.length || [...weights, skyExposureWeight, ...csvIndicators.map(indicator => indicator.weight)].some((weight) => !Number.isFinite(weight) || weight < 0)) {
        throw new Error('Provide one finite, non-negative weight per dataset and for sky exposure.');
    }
    const source = scoreSource(geojson);
    const inputLength = datasets.length + 1 + csvIndicators.length;
    const input = (field: string, value: number) => invertedFields.has(field) ? 1 - value : value;

    // Keep scratch inputs and any previous score out of the returned measurements.
    const features = source.features.map(feature => {
        const properties = getProperties(feature);
        const values = datasets.map(dataset => input(`sjoin.count.${dataset}`, properties.sjoin?.count?.[`${dataset}_norm`] ?? 0));
        values.push(input(SKY_EXPOSURE_FIELD, properties?.sjoin?.avg?.skyExposure_norm ?? 0));
        for (const indicator of csvIndicators) {
            const normalized = properties.csvNormalized as Record<string, number> | undefined;
            values.push(normalized?.[indicator.id] ?? 0);
        }
        return { ...feature, properties: { scoreInputs: values } };
    });

    const scoreFields = [...datasets.map(dataset => `sjoin.count.${dataset}`), SKY_EXPOSURE_FIELD, ...csvIndicators.map(indicator => `csv.${indicator.id}`)];
    const scoreWeights = [...weights, skyExposureWeight, ...csvIndicators.map(indicator => indicator.weight)];
    const result = await new ComputeGpgpu().run({
        collection: { ...source, features },
        variableMapping: { vals: 'scoreInputs' },
        attributeArrays: { vals: inputLength },
        uniformArrays: { weights: scoreWeights.map((weight, index) => !activeFields || activeFields.includes(scoreFields[index]) ? weight : 0) },
        resultField: 'score',
        wgslBody: scoreShader,
    });
    if (result.features.length !== features.length) throw new Error('Incomplete score results.');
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
        if (properties && 'compute' in properties && (!properties.compute || typeof properties.compute !== 'object' || Array.isArray(properties.compute))) {
            throw new TypeError('Cannot store a score under a non-object compute property.');
        }
        if (properties?.compute?.score === value) return;
        if (scored === source) scored = { ...source, features: source.features.slice() };
        scored.features[i] = { ...feature, properties: {
            ...properties, compute: { ...properties?.compute, score: value },
        } };
    });
    return scored;
}
