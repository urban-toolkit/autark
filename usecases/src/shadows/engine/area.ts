import type { FeatureCollection } from 'geojson';
import { accumulateShadows } from './accrual';
import { computeDepthShadows } from './depth';
import {
    buildDirectionGraph,
    evaluateDirectionGraph,
    type DirectionShadowCache,
} from './direction-graph';
import { buildPreviewGrid, gridSunDirection } from './preview';
import { sampleBuildingSurfaces } from './scene';
import { buildDailySampleInstants } from './time';
import type { ShadowTriangle, ShadowVector } from './reference';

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
    origin: [number, number], triangles: readonly ShadowTriangle[], bounds: [number, number, number, number],
    timestamp: string, hours: number, days: number,
    options: {
        signal?: AbortSignal;
        onProgress?: (completed: number, total: number) => void;
        onPhase?: (message: string) => void;
        center?: [number, number];
        metricCrs?: string;
        timeZone?: string;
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
    if (!bounds.every(Number.isFinite) || bounds[0] >= bounds[2] || bounds[1] >= bounds[3]) throw new Error('Invalid loaded-area bounds.');
    if (!Number.isSafeInteger(hours) || hours < 0 || hours > 24) throw new Error('Choose 1 to 24 hours, or an instant.');
    if (!Number.isSafeInteger(days) || days < 1 || days > 366) throw new Error('Choose 1 to 366 whole days.');
    options.signal?.throwIfAborted();
    const instant = hours === 0;
    const step = instant ? 1 : (options.stepMinutes ?? 15);
    const gridSize = options.gridSize ?? AREA_GRID_SIZE;
    const dailyInstants = buildDailySampleInstants(timestamp, hours, days, step, options.timeZone);
    const dailyDirections = dailyInstants.map(day =>
        day.map(iso => gridSunDirection(iso, options.center, options.metricCrs)));
    if (!dailyDirections.some(day => day.some(direction => direction[2] > 0))) throw new Error(NO_DAYLIGHT);
    const grid = buildPreviewGrid(origin, bounds, gridSize, options.metricCrs);
    const surfaces = sampleBuildingSurfaces(triangles);
    const receivers = [...grid.receivers, ...surfaces.map(surface => surface.point)];
    const normals: ShadowVector[] = [...grid.receivers.map((): ShadowVector => [0, 0, 1]), ...surfaces.map(surface => surface.normal)];

    const totalSamples = dailyDirections.reduce((sum, day) => sum + day.length, 0);
    let result: { grossMinutes: number[]; continuousMinutes: number[]; validMinutes: number };
    let evaluatedSamples = totalSamples;
    let cacheHits = 0;

    if ((options.clusterToleranceDegrees !== undefined && options.clusterToleranceDegrees > 0) || options.cache) {
        const graph = buildDirectionGraph(dailyDirections, options.clusterToleranceDegrees ?? 0);
        const graphRes = await evaluateDirectionGraph(
            receivers.length,
            graph,
            step,
            async (sun) => {
                options.signal?.throwIfAborted();
                const statuses = await computeDepthShadows(receivers, sun, triangles, {
                    resolution: AREA_DEPTH_RESOLUTION,
                    biasMeters: AREA_DEPTH_BIAS_METERS,
                });
                options.signal?.throwIfAborted();
                const mask = new Uint8Array(receivers.length);
                for (let i = 0; i < receivers.length; i++) {
                    const n = normals[i];
                    const facesAway = n[0] * sun[0] + n[1] * sun[1] + n[2] * sun[2] <= 0;
                    if (statuses[i] !== 'no-daylight' && (statuses[i] === 'shadow' || facesAway)) {
                        mask[i] = 1;
                    }
                }
                return mask;
            },
            {
                cache: options.cache,
                sceneKey: options.sceneKey,
                signal: options.signal,
                onProgress: options.onProgress,
            },
        );
        result = graphRes;
        evaluatedSamples = graphRes.evaluatedNodes;
        cacheHits = graphRes.cacheHits;
    } else {
        let completed = 0;
        result = await accumulateShadows(receivers, triangles, dailyDirections, step, normals, async (points, sun, casters) => {
            options.signal?.throwIfAborted();
            const statuses = await computeDepthShadows(points, sun, casters, { resolution: AREA_DEPTH_RESOLUTION, biasMeters: AREA_DEPTH_BIAS_METERS });
            options.signal?.throwIfAborted();
            options.onProgress?.(++completed, totalSamples);
            return statuses.map(status => status === 'shadow' ? { status, sourceId: 'depth-map' } : { status });
        });
    }

    options.signal?.throwIfAborted();
    if (options.onPhase) {
        options.onPhase('Aggregating ground & building surface shadows…');
        await new Promise<void>(resolve => setTimeout(resolve, 0));
    }
    const records = new Map<string, { sourceId: string; area: number; grossMinutes: number; continuousMinutes: number }>();
    surfaces.forEach((surface, index) => {
        const record = records.get(surface.sourceId) ?? { sourceId: surface.sourceId, area: 0, grossMinutes: 0, continuousMinutes: 0 };
        record.area += surface.area;
        record.grossMinutes += result.grossMinutes[grid.receivers.length + index] * surface.area;
        record.continuousMinutes += result.continuousMinutes[grid.receivers.length + index] * surface.area;
        records.set(surface.sourceId, record);
    });
    const buildings = [...records.values()].map(record => ({ ...record, grossMinutes: record.grossMinutes / record.area,
        continuousMinutes: record.continuousMinutes / record.area }));
    return {
        raster: {
            type: 'FeatureCollection',
            bbox: grid.bbox,
            features: [{
                type: 'Feature',
                geometry: null,
                properties: {
                    rasterResX: gridSize,
                    rasterResY: gridSize,
                    gross: new Float32Array(result.grossMinutes.slice(0, grid.receivers.length)),
                    continuous: new Float32Array(result.continuousMinutes.slice(0, grid.receivers.length)),
                },
            }],
        },
        buildings,
        validMinutes: result.validMinutes,
        evaluatedSamples,
        totalSamples,
        cacheHits,
    };
}
