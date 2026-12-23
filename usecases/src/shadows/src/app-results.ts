import type { FeatureCollection } from 'geojson';
import { AREA_GRID_SIZE, type computeAreaShadows } from './compute-shadow';
import { MANHATTAN_TIME_ZONE } from './data';
import { buildDiffDisplayBand, computeScenarioDiffMetrics } from './scenario';
import { buildDisplayBand, type RoiMask, type RoiMetrics, type ShadowMetricMode } from './metrics';

export type AreaResult = Awaited<ReturnType<typeof computeAreaShadows>>;

type Band = 'gross' | 'continuous';

/** Map receives a display band. Keep the original samples for metrics and slider changes. */
function raster(bbox: FeatureCollection['bbox'], band: Band | 'delta', values: Float32Array): FeatureCollection<null> {
    return {
        type: 'FeatureCollection',
        bbox,
        features: [
            {
                type: 'Feature',
                geometry: null,
                properties: { rasterResX: AREA_GRID_SIZE, rasterResY: AREA_GRID_SIZE, [band]: values },
            },
        ],
    };
}

export function buildPreview(result: AreaResult, mode: Band, hours: number) {
    const raw = result.raster.features[0].properties?.[mode] as Float32Array;
    const maxMinutes = hours * 60;
    return {
        mode,
        rawValues: raw,
        bbox: result.raster.bbox as [number, number, number, number],
        gridSize: AREA_GRID_SIZE,
        buildingValues: new Map(
            result.buildings.map((b) => [b.sourceId, mode === 'gross' ? b.grossMinutes : b.continuousMinutes]),
        ),
        windowMinutes: maxMinutes,
    };
}

export type CachedPreview = ReturnType<typeof buildPreview>;

export function previewRaster(preview: CachedPreview, mask: RoiMask | null, range: [number, number]) {
    return raster(preview.bbox, preview.mode, buildDisplayBand(preview.rawValues, mask, ...range));
}

export function describePreview(
    result: AreaResult,
    metrics: RoiMetrics | null,
    mode: Band,
    period: { localDateTime: string; days: number; hours: number },
) {
    const { localDateTime, days, hours } = period;
    const meanMin = metrics ? metrics.meanValue.toFixed(1) : '0.0';
    const graphNote =
        result.evaluatedSamples !== undefined && result.totalSamples !== undefined
            ? ` Direction graph: ${result.evaluatedSamples} GPU + ${result.cacheHits ?? 0} cached / ${result.totalSamples} samples.`
            : '';
    return (
        `${mode === 'gross' ? 'Mean daily total' : 'Max daily continuous'} from ${localDateTime} (${MANHATTAN_TIME_ZONE}): ` +
        `${days} d × ${hours} h/d (15-min steps), ROI mean ${meanMin} min, ${result.validMinutes} daylight min.${graphNote}`
    );
}

/** Compare the same band at the same cells before applying the display mask. */
export function compareBands(
    baselineRes: AreaResult,
    proposedRes: AreaResult,
    mask: RoiMask,
    limitToRoi: boolean,
    mode: ShadowMetricMode,
    hours: number,
) {
    const isInstant = mode === 'instant';
    const bandKey: 'gross' | 'continuous' = mode === 'continuous' ? 'continuous' : 'gross';
    const windowMinutes = isInstant ? 1 : hours * 60;
    const baseBand = baselineRes.raster.features[0].properties?.[bandKey] as Float32Array;
    const propBand = proposedRes.raster.features[0].properties?.[bandKey] as Float32Array;
    const { delta, metrics } = computeScenarioDiffMetrics(baseBand, propBand, mask, mode, windowMinutes);
    const displayDelta = buildDiffDisplayBand(delta, limitToRoi ? mask : null);
    const minimumImpactScale = isInstant ? 1 : 15;
    const removedMax = Math.max(metrics.maxRemoved, minimumImpactScale);
    const addedMax = Math.max(metrics.maxAdded, minimumImpactScale);

    const overlay = {
        raster: raster(baselineRes.raster.bbox, 'delta', displayDelta),
        mode: bandKey,
        removedMax,
        addedMax,
    };
    return { overlay, metrics };
}
