import { AnalysisScenes } from './compute-scene';
import type { FeatureCollection } from 'geojson';
import { MANHATTAN_CENTER, MANHATTAN_SHADOW_CRS, MANHATTAN_TIME_ZONE } from './data';
import { prepareShadowScene } from './geometry';
import { AREA_GRID_SIZE, NO_DAYLIGHT, computeAreaShadows } from './compute-shadow';
import { DirectionShadowCache } from './compute-temporal';
import { accumulateSourceAttributionAsync, type AttributionRule } from './compute-attribution';
import { buildPreviewGrid, gridSunDirection } from './grid';
import { buildDailySampleInstants } from './solar';
import type { RoiMask } from './metrics';

export type AreaOptions = NonNullable<Parameters<typeof computeAreaShadows>[6]>;
type Scene = ReturnType<typeof prepareShadowScene>;
type Bounds = [number, number, number, number];
type Period = { localDateTime: string; hours: number; days: number };

function directionTolerance(days: number) {
    return days > 31 ? 5 : days >= 2 ? 2 : 0;
}

/** Sampling and caching policy for one Manhattan session. Revision zero is
 * reserved for the immutable baseline, including after resetting a proposal. */
export class ShadowQueries {
    private readonly scenes = new AnalysisScenes();
    private readonly cache = new DirectionShadowCache(512);
    private baseline?: Scene;
    private proposal?: Scene;

    invalidateProposal() {
        this.scenes.clear();
        this.proposal = undefined;
    }

    dispose() {
        this.invalidateProposal();
        this.baseline = undefined;
        this.cache.clear();
    }

    scene(buildings: FeatureCollection, crs: string, revision: number) {
        if (this.baseline && this.baseline.workspaceCrs !== crs) this.dispose();
        if (!revision) return (this.baseline ??= prepareShadowScene(buildings, crs, MANHATTAN_SHADOW_CRS));
        return (this.proposal ??= prepareShadowScene(buildings, crs, MANHATTAN_SHADOW_CRS));
    }

    area(scene: Scene, revision: number, bounds: Bounds, period: Period, options: AreaOptions = {}) {
        const { localDateTime, hours, days } = period;
        const gridSize = options.gridSize ?? AREA_GRID_SIZE;
        return computeAreaShadows(scene.origin, scene.triangles, bounds, localDateTime, hours, days, {
            ...options,
            center: MANHATTAN_CENTER,
            metricCrs: scene.crs,
            workspaceCrs: scene.workspaceCrs,
            timeZone: MANHATTAN_TIME_ZONE,
            clusterToleranceDegrees: options.clusterToleranceDegrees ?? directionTolerance(days),
            scenes: this.scenes,
            cache: this.cache,
            sceneKey: `${scene.workspaceCrs}:rev${revision}:g${gridSize}`,
        });
    }

    /** Keep the raw monthly bands so changing an ROI or weight needs no new rendering. */
    async monthly(
        scene: Scene,
        revision: number,
        bounds: Bounds,
        year: number,
        startClock: string,
        hours: number,
        isCurrent: () => boolean,
        options?: { signal?: AbortSignal; onProgress?: (month: number, total: number) => void },
    ) {
        const profileGridSize = 128;
        const windowMinutes = hours * 60;
        const bands: (Float32Array | null)[] = [];
        for (let m = 1; m <= 12; m++) {
            options?.signal?.throwIfAborted();
            if (!isCurrent()) return undefined;
            options?.onProgress?.(m, 12);
            const monthStr = String(m).padStart(2, '0');
            const localStart = `${year}-${monthStr}-21T${startClock}`;
            try {
                const res = await this.area(
                    scene,
                    revision,
                    bounds,
                    { localDateTime: localStart, hours, days: 1 },
                    {
                        signal: options?.signal,
                        gridSize: profileGridSize,
                        groundOnly: true,
                        stepMinutes: 30,
                        clusterToleranceDegrees: 2,
                    },
                );
                bands.push(res.raster.features[0].properties?.gross as Float32Array);
            } catch (error) {
                // A window with no daylight that month counts as no shadow; any other failure is reported.
                if (!(error instanceof Error && error.message === NO_DAYLIGHT)) throw error;
                bands.push(null);
            }
        }
        options?.signal?.throwIfAborted();
        return { gridSize: profileGridSize, windowMinutes, bands };
    }

    attribution(
        scene: Scene,
        bounds: Bounds,
        mask: RoiMask,
        period: Period,
        rule: AttributionRule,
        options?: Pick<AreaOptions, 'signal' | 'onProgress'>,
    ) {
        const { localDateTime, hours, days } = period;
        // Match the citywide shadow grid so small ROIs retain enough receiver samples
        // to identify the buildings responsible for their visible shadow.
        const gridSize = AREA_GRID_SIZE;
        const step = hours === 0 ? 1 : 30;
        const dailyInstants = buildDailySampleInstants(localDateTime, hours, days, step, MANHATTAN_TIME_ZONE);
        const dailyDirections = dailyInstants.map((day) =>
            day.map((iso) => gridSunDirection(iso, MANHATTAN_CENTER, MANHATTAN_SHADOW_CRS)),
        );
        const grid = buildPreviewGrid(scene.origin, bounds, gridSize, scene.crs, scene.workspaceCrs);
        const roiReceivers = grid.receivers.filter((_, idx) => mask.mask[idx] === 1);
        if (!roiReceivers.length) {
            throw new Error('The drawn ROI polygon contains no grid sample points. Draw a slightly larger region.');
        }
        // Subsample deterministically so interactive ROI ray tracing stays fast and non-blocking.
        const maxReceivers = 140;
        const stride = Math.max(1, Math.ceil(roiReceivers.length / maxReceivers));
        const sampledReceivers = stride === 1 ? roiReceivers : roiReceivers.filter((_, idx) => idx % stride === 0);
        const effectiveCellAreaM2 = mask.cellAreaM2 * (roiReceivers.length / sampledReceivers.length);

        return accumulateSourceAttributionAsync(
            sampledReceivers,
            scene.triangles,
            dailyDirections,
            step,
            effectiveCellAreaM2,
            {
                rule,
                clusterToleranceDegrees: directionTolerance(days),
                signal: options?.signal,
                onProgress: options?.onProgress,
            },
        );
    }
}
