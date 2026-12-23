import { createCoordinateTransform, DEFAULT_WORKSPACE_CRS, pointInRing } from '@urban-toolkit/autk-core';
import type { FeatureCollection } from 'geojson';
import { MANHATTAN_SHADOW_CRS } from './data';

/** Closed or open WGS84 `[lon, lat]` polygon ring defining a region of interest (ROI). */
export type RoiPolygon = readonly (readonly [number, number])[];

export type ShadowMetricMode = 'instant' | 'gross' | 'continuous';

export interface RoiMask {
    /** 1 when the cell center is inside the ROI polygon, 0 when outside. */
    mask: Uint8Array;
    /** Approximate metric ground area (m²) of each grid cell in the local metric CRS. */
    cellAreaM2: number;
    /** Total cells inside the ROI polygon. */
    insideCount: number;
}

export interface RoiMetrics {
    mode: ShadowMetricMode;
    /** Number of ROI cells with finite shadow measurements. */
    validCells: number;
    /** Number of ROI cells with missing/invalid (`NaN`) measurements. */
    noDataCells: number;
    /** Total valid ground area inside the ROI (m²). */
    totalAreaM2: number;
    /**
     * Shadowed area in m²:
     * - `instant`: sum of shadowed cell areas (`value > 0`).
     * - `gross` / `continuous`: time-weighted area `sum((minutes / windowMinutes) * cellAreaM2)`.
     */
    shadowedAreaM2: number;
    /** Fraction of valid ROI area in shadow (`shadowedAreaM2 / totalAreaM2`), in `[0, 1]`. */
    shadowFraction: number;
    /** Mean shadow duration across valid ROI cells (minutes for accrual; 0..1 fraction for instant). */
    meanValue: number;
    /** Maximum shadow duration across valid ROI cells (minutes for accrual; 0..1 for instant). */
    maxValue: number;
    /** Denominator in minutes used to normalize accrual weighted area (`1` for instant). */
    windowMinutes: number;
}

export interface MonthlyShadowSample {
    /** Short month label, e.g. `'Jan'`. */
    month: string;
    /** 1-based month number (`1..12`). */
    monthIndex: number;
    /** Time-weighted shadowed ROI area in m². */
    weightedAreaM2: number;
    /** Signed weight in `[-1, +1]` (positive = shade desired, negative = shade undesired). */
    weight: number;
    /** Signed weighted shadow score (`weightedAreaM2 * weight`). */
    score: number;
}

export const MONTH_LABELS = [
    'Jan',
    'Feb',
    'Mar',
    'Apr',
    'May',
    'Jun',
    'Jul',
    'Aug',
    'Sep',
    'Oct',
    'Nov',
    'Dec',
] as const;

/**
 * Default monthly comfort weight preset inspired by Shadow Profiler Table 3:
 * negative in cold months (shade undesired), neutral in transition months,
 * positive in warm summer months (shade desired). Configurable by the user.
 */
export const DEFAULT_MONTHLY_WEIGHTS: readonly number[] = [
    -1.0, -1.0, -0.5, 0.0, 0.5, 1.0, 1.0, 1.0, 0.5, 0.0, -0.5, -1.0,
];

/**
 * Computes the metric cell area (m²) and optional polygon ROI mask for a ground grid.
 *
 * When `polygon` is `null` or has fewer than 3 vertices, every cell is marked inside (`1`).
 */
export function buildRoiMask(
    bounds: readonly [number, number, number, number],
    size: number,
    polygon: RoiPolygon | null,
    workspaceCrs = DEFAULT_WORKSPACE_CRS,
    metricCrs = MANHATTAN_SHADOW_CRS,
): RoiMask {
    const [west, south, east, north] = bounds;
    const toMetric = createCoordinateTransform(workspaceCrs, metricCrs);
    const [x0, y0] = toMetric([west, south]);
    const [x1, y1] = toMetric([east, north]);
    const cellAreaM2 = Math.abs((x1 - x0) * (y1 - y0)) / (size * size);

    const total = size * size;
    const mask = new Uint8Array(total);
    if (!polygon || polygon.length < 3) {
        mask.fill(1);
        return { mask, cellAreaM2, insideCount: total };
    }

    const closedRing: [number, number][] = polygon.map(([lon, lat]) => [lon, lat]);
    const first = closedRing[0];
    const last = closedRing[closedRing.length - 1];
    if (first[0] !== last[0] || first[1] !== last[1]) {
        closedRing.push([first[0], first[1]]);
    }

    const toLonLat = createCoordinateTransform(workspaceCrs, 'EPSG:4326');
    let insideCount = 0;
    for (let y = 0; y < size; y++) {
        const wy = south + ((y + 0.5) * (north - south)) / size;
        for (let x = 0; x < size; x++) {
            const wx = west + ((x + 0.5) * (east - west)) / size;
            const [lon, lat] = toLonLat([wx, wy]);
            if (pointInRing([lon, lat], closedRing)) {
                mask[y * size + x] = 1;
                insideCount++;
            }
        }
    }
    return { mask, cellAreaM2, insideCount };
}

/**
 * Computes area-weighted shadow metrics over a fixed analysis grid and ROI mask.
 *
 * Keeps `NaN` (`no data`) distinct from valid `0` shadow, and depends solely on
 * raw grid values and the fixed ROI mask (invariant to camera, palette, or display cutoffs).
 */
export function computeRoiMetrics(
    values: ArrayLike<number>,
    roiMask: RoiMask,
    mode: ShadowMetricMode,
    windowMinutes: number,
    // Scenario comparisons require a finite delta so both sides cover the same ground.
    comparisonDelta?: Float32Array,
): RoiMetrics {
    const denom = mode === 'instant' ? 1 : Math.max(windowMinutes, 1);
    let validCells = 0;
    let noDataCells = 0;
    let sumValue = 0;
    let sumWeightedFraction = 0;
    let maxValue = 0;

    for (let i = 0; i < values.length; i++) {
        if (roiMask.mask[i] !== 1) continue;
        const v = values[i];
        if (!Number.isFinite(v) || (comparisonDelta && !Number.isFinite(comparisonDelta[i]))) {
            noDataCells++;
            continue;
        }
        validCells++;
        sumValue += v;
        if (v > maxValue) maxValue = v;
        if (mode === 'instant') {
            if (v > 0) sumWeightedFraction += 1;
        } else {
            sumWeightedFraction += Math.min(Math.max(v, 0) / denom, 1);
        }
    }

    const totalAreaM2 = validCells * roiMask.cellAreaM2;
    const shadowedAreaM2 = sumWeightedFraction * roiMask.cellAreaM2;
    return {
        mode,
        validCells,
        noDataCells,
        totalAreaM2,
        shadowedAreaM2,
        shadowFraction: totalAreaM2 > 0 ? shadowedAreaM2 / totalAreaM2 : 0,
        meanValue: validCells > 0 ? sumValue / validCells : 0,
        maxValue,
        windowMinutes: denom,
    };
}

/**
 * Applies ROI masking and a visual display cutoff `[minDisplay, maxDisplay]` to a
 * copy of the raw raster band so display thresholds never mutate underlying statistics.
 *
 * Cells outside the ROI or strictly below `minDisplay` become `NaN` (transparent).
 */
export function buildDisplayBand(
    rawValues: Float32Array,
    roiMask: RoiMask | null,
    minDisplay: number,
    maxDisplay: number,
): Float32Array {
    const out = new Float32Array(rawValues.length);
    const lo = Math.max(0, minDisplay);
    const hi = Math.max(lo, maxDisplay);
    for (let i = 0; i < rawValues.length; i++) {
        if (roiMask && roiMask.mask[i] !== 1) {
            out[i] = Number.NaN;
            continue;
        }
        const v = rawValues[i];
        if (!Number.isFinite(v) || (lo > 0 && v < lo)) {
            out[i] = Number.NaN;
        } else {
            out[i] = Math.min(v, hi);
        }
    }
    return out;
}

/** Computes signed monthly shadow scores from per-month weighted areas and weights in `[-1, +1]`. */
export function computeMonthlyScores(
    monthlyAreasM2: readonly number[],
    weights: readonly number[] = DEFAULT_MONTHLY_WEIGHTS,
): { samples: MonthlyShadowSample[]; totalScore: number } {
    if (monthlyAreasM2.length !== 12 || weights.length !== 12) {
        throw new Error('Monthly shadow score requires 12 monthly areas and 12 weights.');
    }
    let totalScore = 0;
    const samples: MonthlyShadowSample[] = MONTH_LABELS.map((month, idx) => {
        const area = Number.isFinite(monthlyAreasM2[idx]) ? Math.max(0, monthlyAreasM2[idx]) : 0;
        const w = Number.isFinite(weights[idx]) ? Math.max(-1, Math.min(1, weights[idx])) : 0;
        const score = area * w;
        totalScore += score;
        return { month, monthIndex: idx + 1, weightedAreaM2: area, weight: w, score };
    });
    return { samples, totalScore };
}

/** Converts monthly shadow metrics into a GeoJSON `FeatureCollection` for `AutkPlot`. */
export function monthlySamplesToCollection(samples: readonly MonthlyShadowSample[]): FeatureCollection {
    return {
        type: 'FeatureCollection',
        features: samples.map((sample) => ({
            type: 'Feature',
            id: sample.monthIndex,
            geometry: null as unknown as GeoJSON.Geometry,
            properties: {
                month: sample.month,
                monthIndex: sample.monthIndex,
                weightedAreaHa: Number((sample.weightedAreaM2 / 10_000).toFixed(3)),
                weightedAreaM2: Math.round(sample.weightedAreaM2),
                weight: sample.weight,
                scoreHa: Number((sample.score / 10_000).toFixed(3)),
            },
        })),
    };
}
