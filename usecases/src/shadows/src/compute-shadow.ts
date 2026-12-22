import type { FeatureCollection } from 'geojson';
import { AnalysisScenes, type Analysis } from './compute-scene';
import { buildDirectionGraph, evaluateDirectionGraph, type DirectionShadowCache } from './compute-temporal';
import { gridSunDirection } from './grid';
import { buildDailySampleInstants } from './solar';
import type { ShadowTriangle, ShadowVector } from './geometry';

/** The ground grid covers the loaded area's bounding rectangle, including outside its polygon. */
export const AREA_GRID_SIZE = 512;
export const AREA_DEPTH_RESOLUTION = 4096;
// Suppresses much of the facade self-shadowing at city-wide depth-map resolution;
// like all depth bias, this can hide real occluders close to the receiver.
export const AREA_DEPTH_BIAS_METERS = 1;
/** The error a query with no daytime sample throws. */
export const NO_DAYLIGHT = 'There is no daylight during this interval.';

/** Approximate ground and area-weighted building-surface shadows across the loaded scene. */
export async function computeAreaShadows(
    origin: [number, number],
    triangles: readonly ShadowTriangle[],
    bounds: [number, number, number, number],
    timestamp: string,
    hours: number,
    days: number,
    options: {
        signal?: AbortSignal;
        onProgress?: (completed: number, total: number) => void;
        onPhase?: (message: string) => void;
        center?: [number, number];
        metricCrs?: string;
        workspaceCrs?: string;
        timeZone?: string;
        /** Forward uses every sampled direction and bypasses the approximate graph cache. */
        method?: 'depth' | 'forward';
        scenes?: AnalysisScenes;
        groundOnly?: boolean;
        gridSize?: number;
        stepMinutes?: number;
        clusterToleranceDegrees?: number;
        cache?: DirectionShadowCache;
        sceneKey?: string;
    } = {},
): Promise<{
    raster: FeatureCollection<null>;
    buildings: Array<{ sourceId: string; area: number; grossMinutes: number; continuousMinutes: number }>;
    validMinutes: number;
    evaluatedSamples?: number;
    totalSamples?: number;
    cacheHits?: number;
}> {
    if (!bounds.every(Number.isFinite) || bounds[0] >= bounds[2] || bounds[1] >= bounds[3])
        throw new Error('Invalid loaded-area bounds.');
    if (!Number.isSafeInteger(hours) || hours < 0 || hours > 24)
        throw new Error('Choose 1 to 24 hours, or an instant.');
    if (!Number.isSafeInteger(days) || days < 1 || days > 366) throw new Error('Choose 1 to 366 whole days.');
    options.signal?.throwIfAborted();
    const instant = hours === 0;
    const step = instant ? 1 : (options.stepMinutes ?? 15);
    const gridSize = options.gridSize ?? AREA_GRID_SIZE;
    const dailyInstants = buildDailySampleInstants(timestamp, hours, days, step, options.timeZone);
    const dailyDirections = dailyInstants.map((day) =>
        day.map((iso) => gridSunDirection(iso, options.center, options.metricCrs)),
    );
    if (!dailyDirections.some((day) => day.some((direction) => direction[2] > 0))) throw new Error(NO_DAYLIGHT);
    const scenes = options.scenes ?? new AnalysisScenes();
    try {
        return await scenes.use(
            {
                origin,
                bounds,
                triangles,
                gridSize,
                metricCrs: options.metricCrs,
                workspaceCrs: options.workspaceCrs,
                groundOnly: options.groundOnly ?? false,
            },
            async (analysis) => {
                const result = await evaluateSchedule(analysis, dailyDirections, step, options);
                return reportArea(analysis, gridSize, result);
            },
        );
    } finally {
        if (!options.scenes) scenes.clear();
    }
}

async function evaluateSchedule(
    { render, receiverCount }: Analysis,
    dailyDirections: ShadowVector[][],
    step: number,
    options: NonNullable<Parameters<typeof computeAreaShadows>[6]>,
) {
    const settings = {
        resolution: AREA_DEPTH_RESOLUTION,
        biasMeters: AREA_DEPTH_BIAS_METERS,
        signal: options.signal,
    };
    const totalSamples = dailyDirections.reduce((sum, day) => sum + day.length, 0);
    let result: { grossMinutes: number[]; continuousMinutes: number[]; validMinutes: number };
    let evaluatedSamples: number;
    let cacheHits = 0;

    if (options.method === 'forward') {
        // Keep time boundaries in the app. A nighttime gap ends a continuous run.
        const scene = await render();
        const grossMinutes = new Array<number>(receiverCount).fill(0);
        const continuousMinutes = new Array<number>(receiverCount).fill(0);
        evaluatedSamples = 0;
        let completed = 0;
        for (const day of dailyDirections) {
            for (let i = 0; i < day.length;) {
                options.signal?.throwIfAborted();
                if (day[i][2] <= 0) {
                    i++;
                    completed++;
                    continue;
                }
                const start = i;
                while (i < day.length && day[i][2] > 0) i++;
                const run = await scene.run({
                    sampling: { type: 'directions', directions: day.slice(start, i) },
                    ...settings,
                });
                for (let r = 0; r < receiverCount; r++) {
                    grossMinutes[r] += (run.count[r] * step) / dailyDirections.length;
                    continuousMinutes[r] = Math.max(continuousMinutes[r], run.longestRun[r] * step);
                }
                evaluatedSamples += i - start;
                completed += i - start;
                options.onProgress?.(completed, totalSamples);
            }
        }
        options.signal?.throwIfAborted();
        result = { grossMinutes, continuousMinutes, validMinutes: evaluatedSamples * step };
    } else {
        const graph = buildDirectionGraph(dailyDirections, options.clusterToleranceDegrees ?? 0);
        const analysis = await evaluateDirectionGraph(
            receiverCount,
            graph,
            step,
            {
                size: options.cache ? 8 : 1,
                async batch(directions) {
                    const scene = await render();
                    const result = await scene.run({
                        ...settings,
                        sampling: { type: 'directions', directions },
                        output: 'masks',
                    });
                    return result.masks!;
                },
            },
            options,
        );
        result = analysis;
        evaluatedSamples = analysis.evaluatedNodes;
        cacheHits = analysis.cacheHits;
    }

    options.signal?.throwIfAborted();
    if (options.onPhase) {
        options.onPhase('Aggregating ground & building surface shadows…');
        await new Promise<void>((resolve) => setTimeout(resolve, 0));
    }
    return { ...result, evaluatedSamples, totalSamples, cacheHits };
}

function reportArea(
    { grid, surfaces }: Analysis,
    gridSize: number,
    result: Awaited<ReturnType<typeof evaluateSchedule>>,
) {
    const { evaluatedSamples, totalSamples, cacheHits } = result;
    const records = new Map<
        string,
        { sourceId: string; area: number; grossMinutes: number; continuousMinutes: number }
    >();
    surfaces.forEach((surface, index) => {
        const record = records.get(surface.sourceId) ?? {
            sourceId: surface.sourceId,
            area: 0,
            grossMinutes: 0,
            continuousMinutes: 0,
        };
        record.area += surface.area;
        record.grossMinutes += result.grossMinutes[grid.receivers.length + index] * surface.area;
        record.continuousMinutes += result.continuousMinutes[grid.receivers.length + index] * surface.area;
        records.set(surface.sourceId, record);
    });
    const buildings = [...records.values()].map((record) => ({
        ...record,
        grossMinutes: record.grossMinutes / record.area,
        continuousMinutes: record.continuousMinutes / record.area,
    }));
    return {
        raster: {
            type: 'FeatureCollection' as const,
            bbox: grid.bbox,
            features: [
                {
                    type: 'Feature' as const,
                    geometry: null,
                    properties: {
                        rasterResX: gridSize,
                        rasterResY: gridSize,
                        gross: new Float32Array(result.grossMinutes.slice(0, grid.receivers.length)),
                        continuous: new Float32Array(result.continuousMinutes.slice(0, grid.receivers.length)),
                    },
                },
            ],
        },
        buildings,
        validMinutes: result.validMinutes,
        evaluatedSamples,
        totalSamples,
        cacheHits,
    };
}
