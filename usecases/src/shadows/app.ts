import type { FeatureCollection } from 'geojson';
import { computeBoundingBox } from '@urban-toolkit/autk-core';
import type { DrawTool } from '@urban-toolkit/autk-map';
import { ShadowsData } from './data';
import { ShadowsMap } from './map';
import { MANHATTAN_CENTER, MANHATTAN_SHADOW_CRS, MANHATTAN_TIME_ZONE } from './config';
import { prepareShadowScene } from './engine/scene';
import { fillMissingBuildingHeights } from './engine/heights';
import { filterPillars } from './engine/footprint';
import { AREA_GRID_SIZE, NO_DAYLIGHT, computeAreaShadows } from './engine/area';
import { DirectionShadowCache } from './engine/direction-graph';
import {
    accumulateSourceAttributionAsync,
    type AttributionRule,
    type SourceAttributionResult,
} from './engine/attribution';
import { buildPreviewGrid, gridSunDirection } from './engine/preview';
import { buildDailySampleInstants } from './engine/time';
import {
    defaultMassingBlocks,
    totalMassingHeight,
    type MassingBlock,
} from '../shared/building-massing';
import {
    applyScenarioEdits,
    buildDiffDisplayBand,
    computeScenarioDiffMetrics,
    type BuildingEdit,
    type ScenarioDiffMetrics,
} from './engine/scenarios';
import {
    buildDisplayBand,
    buildRoiMask,
    computeMonthlyScores,
    computeRoiMetrics,
    DEFAULT_MONTHLY_WEIGHTS,
    type MonthlyShadowSample,
    type RoiMask,
    type RoiMetrics,
    type RoiPolygon,
    type ShadowMetricMode,
} from './engine/metrics';

interface CachedPreview {
    mode: ShadowMetricMode;
    bandKey: 'gross' | 'continuous';
    rawValues: Float32Array;
    bbox: [number, number, number, number];
    gridSize: number;
    buildingValues: ReadonlyMap<string, number>;
    windowMinutes: number;
}

export class ShadowsApp {
    private readonly data = new ShadowsData();
    private map!: ShadowsMap;
    private roads!: FeatureCollection;
    private baselineBuildings!: FeatureCollection;
    private buildings!: FeatureCollection;
    private heightEstimate!: ReturnType<typeof fillMissingBuildingHeights>;
    private footprintFilter!: ReturnType<typeof filterPillars>;
    private areaBounds!: [number, number, number, number];
    private previewRevision = 0;
    private scenarioRevision = 0;
    private readonly directionCache = new DirectionShadowCache(512);
    private baselineQueryCache = new Map<string, Awaited<ReturnType<typeof computeAreaShadows>>>();
    private previewScene?: ReturnType<typeof prepareShadowScene>;
    private baselineScene?: ReturnType<typeof prepareShadowScene>;
    private scenarioEdits: BuildingEdit[] = [];
    private nextAddedTowerId = 1;
    private drawMode: 'roi' | 'lot' = 'roi';
    private pendingLotBlocks: MassingBlock[] = defaultMassingBlocks(80);
    private roiPolygon: RoiPolygon | null = null;
    private maskDisplayToRoi = true;
    private roiMaskCache?: { gridSize: number; mask: RoiMask };
    private lastPreview?: CachedPreview;
    private lastScenarioDiff?: { raster: FeatureCollection<null>; mode: 'gross' | 'continuous'; removedMax: number; addedMax: number };
    private displayRange: [number, number] = [0, 60];
    private monthlyRawGrids?: { gridSize: number; windowMinutes: number; bands: (Float32Array | null)[] };
    private monthlyAreasM2?: number[];
    private monthlyWeights: number[] = [...DEFAULT_MONTHLY_WEIGHTS];
    private onMetricsChange?: (metrics: RoiMetrics | null, hasRoi: boolean) => void;
    private onMonthlyChange?: (samples: MonthlyShadowSample[], totalScore: number) => void;
    private onScenarioChange?: (edits: readonly BuildingEdit[], selectedSourceId: string | null) => void;
    private onRoiChange?: (ring: RoiPolygon | null) => void;
    private onCameraEnd?: (cam: import('../shared/camera-param').CameraPose) => void;
    private selectedBuildingSourceId: string | null = null;

    public async init(args: {
        canvas: HTMLCanvasElement;
        onProgress: (message: string, note?: string) => void;
    }): Promise<void> {
        const collections = await this.data.load(args.onProgress);
        this.roads = await this.data.db.getLayer('table_osm_roads') as FeatureCollection;
        this.footprintFilter = filterPillars(collections.buildings);
        this.heightEstimate = fillMissingBuildingHeights(this.footprintFilter.collection);
        this.baselineBuildings = this.heightEstimate.collection;
        this.buildings = this.baselineBuildings;
        const areaLayers = this.data.db.getLayersMetadata().filter(layer =>
            ['table_osm_surface', 'table_osm_water', 'table_osm_parks', 'table_osm_roads', 'table_osm_buildings'].includes(layer.name));
        const bounds = (await Promise.all(areaLayers.map(async layer => computeBoundingBox(
            await this.data.db.getLayer(layer.name) as FeatureCollection)))).filter(bound => bound !== null);
        if (!bounds.length) throw new Error('The loaded area has no spatial bounds.');
        this.areaBounds = [Math.min(...bounds.map(bound => bound.minLon)), Math.min(...bounds.map(bound => bound.minLat)),
            Math.max(...bounds.map(bound => bound.maxLon)), Math.max(...bounds.map(bound => bound.maxLat))];
        args.onProgress('Initializing map…');
        this.map = new ShadowsMap(args.canvas);
        await this.map.init(this.data.db.getLayersMetadata(), (name) => this.data.db.getLayer(name), this.roads, this.buildings);
        this.map.enableRoiDrawing((ring) => {
            if (this.drawMode === 'lot') {
                this.drawMode = 'roi';
                this.addScenarioEdit({
                    kind: 'add',
                    sourceId: `proposed-tower-${this.nextAddedTowerId++}`,
                    footprint: ring,
                    heightMeters: totalMassingHeight(this.pendingLotBlocks),
                    blocks: this.pendingLotBlocks,
                });
            } else {
                this.setRoiPolygon(ring);
                this.onRoiChange?.(ring);
            }
        });
        this.map.onCameraEnd((cam) => this.onCameraEnd?.(cam));
        this.map.onBuildingSelection((index) => {
            if (index === null) {
                this.selectedBuildingSourceId = null;
            } else {
                const feature = this.buildings.features[index];
                this.selectedBuildingSourceId = feature ? String(feature.properties?.building_id ?? feature.id ?? '') : null;
            }
            this.map.highlightBuilding(index);
            this.onScenarioChange?.(this.scenarioEdits, this.selectedBuildingSourceId);
        });
    }

    public setCallbacks(callbacks: {
        onMetricsChange?: (metrics: RoiMetrics | null, hasRoi: boolean) => void;
        onMonthlyChange?: (samples: MonthlyShadowSample[], totalScore: number) => void;
        onScenarioChange?: (edits: readonly BuildingEdit[], selectedSourceId: string | null) => void;
        onRoiChange?: (ring: RoiPolygon | null) => void;
        onCameraEnd?: (cam: import('../shared/camera-param').CameraPose) => void;
    }): void {
        this.onMetricsChange = callbacks.onMetricsChange;
        this.onMonthlyChange = callbacks.onMonthlyChange;
        this.onScenarioChange = callbacks.onScenarioChange;
        this.onRoiChange = callbacks.onRoiChange;
        this.onCameraEnd = callbacks.onCameraEnd;
    }

    public setCamera(cam: import('../shared/camera-param').CameraPose | null): void {
        this.map.setCamera(cam);
    }

    public setRoiTool(tool: DrawTool): void {
        this.drawMode = 'roi';
        this.map.setBuildingPicking(false);
        this.map.setRoiTool(tool);
    }

    public startVacantLotDraw(blocks: readonly MassingBlock[]): void {
        this.drawMode = 'lot';
        this.pendingLotBlocks = blocks.map((b) => ({ ...b }));
        this.map.setBuildingPicking(false);
        this.map.setRoiTool('polygon');
    }

    public setBuildingEditPickMode(enabled: boolean): void {
        this.drawMode = 'roi';
        this.map.setRoiTool('none');
        this.map.setBuildingPicking(enabled);
    }

    public getSelectedBuildingSourceId(): string | null {
        return this.selectedBuildingSourceId;
    }

    public getSelectedBuildingHeight(): number | null {
        if (!this.selectedBuildingSourceId) return null;
        const feature = this.buildings.features.find(
            (f) => String(f.properties?.building_id ?? f.id ?? '') === this.selectedBuildingSourceId,
        );
        const h = Number(feature?.properties?.height);
        return Number.isFinite(h) && h > 0 ? Math.round(h) : null;
    }

    public addScenarioEdit(edit: BuildingEdit): void {
        const workspaceCrs = this.data.db.getWorkspaceConfiguration().crs;
        const nextEdits = [...this.scenarioEdits, edit];
        const proposed = applyScenarioEdits(this.baselineBuildings, nextEdits, workspaceCrs);
        this.scenarioEdits = nextEdits;
        this.scenarioRevision++;
        this.buildings = proposed;
        this.previewScene = undefined;
        this.selectedBuildingSourceId = null;
        this.map.updateBuildingsGeometry(this.buildings);
        this.onScenarioChange?.(this.scenarioEdits, null);
    }

    /**
     * Replaces the scenario edit list, filtering out `demolish` and `replace` targets
     * that do not exist in the loaded baseline buildings.
     */
    public setScenarioEdits(edits: readonly BuildingEdit[]): { applied: readonly BuildingEdit[]; skippedIds: string[] } {
        const workspaceCrs = this.data.db.getWorkspaceConfiguration().crs;
        const knownIds = new Set(
            this.baselineBuildings.features.map((f) => String(f.properties?.building_id ?? f.id ?? '')),
        );
        const validEdits: BuildingEdit[] = [];
        const skippedIds: string[] = [];
        for (const edit of edits) {
            if (edit.kind === 'add' || knownIds.has(edit.sourceId)) {
                validEdits.push(edit);
                if (edit.kind === 'add') knownIds.add(edit.sourceId);
                if (edit.kind === 'demolish') knownIds.delete(edit.sourceId);
            } else {
                skippedIds.push(edit.sourceId);
            }
        }
        const buildings = validEdits.length
            ? applyScenarioEdits(this.baselineBuildings, validEdits, workspaceCrs)
            : this.baselineBuildings;
        this.scenarioEdits = validEdits;
        this.scenarioRevision++;
        this.lastScenarioDiff = undefined;
        this.map.clearScenarioDiff();
        this.buildings = buildings;
        this.previewScene = undefined;
        this.selectedBuildingSourceId = null;
        this.nextAddedTowerId = this.scenarioEdits.filter((e) => e.kind === 'add').length + 1;
        this.map.updateBuildingsGeometry(this.buildings);
        this.onScenarioChange?.(this.scenarioEdits, null);
        return { applied: this.scenarioEdits, skippedIds };
    }

    public resetScenarioEdits(): void {
        if (!this.scenarioEdits.length) return; // nothing to undo, and a run in progress stays valid
        this.scenarioEdits = [];
        this.scenarioRevision++;
        this.lastScenarioDiff = undefined;
        this.map.clearScenarioDiff();
        this.buildings = this.baselineBuildings;
        this.previewScene = undefined;
        this.selectedBuildingSourceId = null;
        this.map.updateBuildingsGeometry(this.buildings);
        this.onScenarioChange?.(this.scenarioEdits, null);
    }

    /**
     * Compares the edited proposed scene against the immutable baseline on the exact
     * same grid and sun samples. Rejects stale results if scenario edits change mid-run.
     */
    public async compareScenario(
        localDateTime: string,
        hours: number,
        days: number,
        mode: ShadowMetricMode,
        options?: {
            signal?: AbortSignal;
            onProgress?: (stage: string, completed: number, total: number) => void;
            onPhase?: (message: string) => void;
        },
    ): Promise<ScenarioDiffMetrics | undefined> {
        const revision = ++this.previewRevision;
        const capturedScenarioRev = this.scenarioRevision;
        const workspaceCrs = this.data.db.getWorkspaceConfiguration().crs;
        this.baselineScene ??= prepareShadowScene(this.baselineBuildings, workspaceCrs, MANHATTAN_SHADOW_CRS);
        this.previewScene ??= this.scenarioEdits.length
            ? prepareShadowScene(this.buildings, workspaceCrs, MANHATTAN_SHADOW_CRS)
            : this.baselineScene;

        const isInstant = mode === 'instant';
        const effectiveHours = isInstant ? 0 : hours;
        const effectiveDays = isInstant ? 1 : days;
        const bandKey: 'gross' | 'continuous' = mode === 'continuous' ? 'continuous' : 'gross';
        const windowMinutes = isInstant ? 1 : effectiveHours * 60;
        const clusterToleranceDegrees = effectiveDays > 31 ? 5 : effectiveDays >= 2 ? 2 : 0;
        const baselineKey = `${localDateTime}|${effectiveHours}|${effectiveDays}|${clusterToleranceDegrees}`;

        let baselineRes = this.baselineQueryCache.get(baselineKey);
        if (!baselineRes) {
            baselineRes = await computeAreaShadows(
                this.baselineScene.origin,
                this.baselineScene.triangles,
                this.areaBounds,
                localDateTime,
                effectiveHours,
                effectiveDays,
                {
                    signal: options?.signal,
                    onProgress: (c, t) => options?.onProgress?.('baseline', c, t),
                    onPhase: options?.onPhase,
                    center: MANHATTAN_CENTER,
                    metricCrs: MANHATTAN_SHADOW_CRS,
                    timeZone: MANHATTAN_TIME_ZONE,
                    clusterToleranceDegrees,
                    cache: this.directionCache,
                    sceneKey: `rev0:g${AREA_GRID_SIZE}`,
                },
            );
            if (revision !== this.previewRevision || capturedScenarioRev !== this.scenarioRevision) return undefined;
            if (this.baselineQueryCache.size >= 8) {
                const oldest = this.baselineQueryCache.keys().next().value;
                if (oldest !== undefined) this.baselineQueryCache.delete(oldest);
            }
            this.baselineQueryCache.set(baselineKey, baselineRes);
        }

        const proposedRes = this.scenarioEdits.length
            ? await computeAreaShadows(
                this.previewScene.origin,
                this.previewScene.triangles,
                this.areaBounds,
                localDateTime,
                effectiveHours,
                effectiveDays,
                {
                    signal: options?.signal,
                    onProgress: (c, t) => options?.onProgress?.('proposed', c, t),
                    onPhase: options?.onPhase,
                    center: MANHATTAN_CENTER,
                    metricCrs: MANHATTAN_SHADOW_CRS,
                    timeZone: MANHATTAN_TIME_ZONE,
                    clusterToleranceDegrees,
                    cache: this.directionCache,
                    sceneKey: `rev${this.scenarioRevision}:g${AREA_GRID_SIZE}`,
                },
            )
            : baselineRes;
        if (revision !== this.previewRevision || capturedScenarioRev !== this.scenarioRevision) return undefined;

        const baseBand = baselineRes.raster.features[0].properties?.[bandKey] as Float32Array;
        const propBand = proposedRes.raster.features[0].properties?.[bandKey] as Float32Array;
        if (options?.onPhase) {
            options.onPhase('Updating scenario difference overlay & metrics…');
            await new Promise<void>(resolve => setTimeout(resolve, 0));
        }
        options?.signal?.throwIfAborted();
        if (revision !== this.previewRevision || capturedScenarioRev !== this.scenarioRevision) return undefined;
        const mask = this.getRoiMask(AREA_GRID_SIZE);
        const { delta, metrics } = computeScenarioDiffMetrics(baseBand, propBand, mask, mode, windowMinutes);
        const displayDelta = buildDiffDisplayBand(delta, this.roiPolygon ? mask : null);
        const minimumImpactScale = isInstant ? 1 : 15;
        const removedMax = Math.max(metrics.maxRemoved, minimumImpactScale);
        const addedMax = Math.max(metrics.maxAdded, minimumImpactScale);
        const diffRaster: FeatureCollection<null> = {
            type: 'FeatureCollection',
            bbox: baselineRes.raster.bbox,
            features: [{
                type: 'Feature',
                geometry: null,
                properties: {
                    rasterResX: AREA_GRID_SIZE,
                    rasterResY: AREA_GRID_SIZE,
                    delta: displayDelta,
                },
            }],
        };
        this.lastScenarioDiff = { raster: diffRaster, mode: bandKey, removedMax, addedMax };
        this.map.showScenarioDiff(diffRaster, removedMax, addedMax, bandKey);
        return metrics;
    }

    /** The color scale of the comparison on the map, or undefined when none is shown. */
    public getScenarioDisplayRange(): { removedMax: number; addedMax: number } | undefined {
        return this.lastScenarioDiff && { removedMax: this.lastScenarioDiff.removedMax, addedMax: this.lastScenarioDiff.addedMax };
    }

    /** Updates the independent blue (removed) and red (added) impact color scales. */
    public setScenarioDisplayRange(removedMax: number, addedMax: number): void {
        if (!this.lastScenarioDiff) return;
        this.lastScenarioDiff.removedMax = Math.max(1e-3, removedMax);
        this.lastScenarioDiff.addedMax = Math.max(1e-3, addedMax);
        this.map.showScenarioDiff(
            this.lastScenarioDiff.raster,
            this.lastScenarioDiff.removedMax,
            this.lastScenarioDiff.addedMax,
            this.lastScenarioDiff.mode,
        );
    }

    public setRoiPolygon(ring: RoiPolygon | null): void {
        this.roiPolygon = ring;
        this.roiMaskCache = undefined;
        this.map.showRoiPolygon(ring);
        this.refreshDisplayAndMetrics();
        this.recomputeMonthlyFromRawGrids();
    }

    /** Updates the visual display range `[min, max]` without re-running GPU or altering ROI statistics. */
    public setDisplayRange(minValue: number, maxValue: number): void {
        this.displayRange = [Math.max(0, minValue), Math.max(minValue, maxValue)];
        this.renderDisplayOnly();
    }

    /** Controls whether the map overlay is masked to the selected polygon (Local) or shown citywide (City). */
    public setAreaMaskActive(active: boolean): boolean {
        this.maskDisplayToRoi = active;
        this.map.showRoiPolygon(active ? this.roiPolygon : null);
        if (!this.lastPreview) return false;
        this.renderDisplayOnly();
        return true;
    }

    public setMonthlyWeights(weights: readonly number[]): void {
        this.monthlyWeights = weights.slice(0, 12).map((w) => Number.isFinite(w) ? Math.max(-1, Math.min(1, w)) : 0);
        if (this.monthlyAreasM2) {
            const { samples, totalScore } = computeMonthlyScores(this.monthlyAreasM2, this.monthlyWeights);
            this.onMonthlyChange?.(samples, totalScore);
        }
    }

    public getMonthlyWeights(): readonly number[] {
        return this.monthlyWeights;
    }

    public async showAccrualPreview(localDateTime: string, hours: number, days: number, mode: 'gross' | 'continuous',
        options?: Parameters<typeof computeAreaShadows>[6]): Promise<string | undefined> {
        const revision = ++this.previewRevision;
        // The scene this run computes; an edit during the run makes its result stale.
        const scenarioRev = this.scenarioRevision;
        const onBaseline = this.scenarioEdits.length === 0;
        const scene = this.previewScene ??= prepareShadowScene(this.buildings, this.data.db.getWorkspaceConfiguration().crs, MANHATTAN_SHADOW_CRS);
        const clusterToleranceDegrees = days > 31 ? 5 : days >= 2 ? 2 : 0;
        const result = await computeAreaShadows(scene.origin, scene.triangles, this.areaBounds, localDateTime, hours, days,
            {
                ...options,
                center: MANHATTAN_CENTER,
                metricCrs: MANHATTAN_SHADOW_CRS,
                timeZone: MANHATTAN_TIME_ZONE,
                clusterToleranceDegrees,
                cache: this.directionCache,
                sceneKey: `rev${scenarioRev}:g${AREA_GRID_SIZE}`,
            });
        if (revision !== this.previewRevision || scenarioRev !== this.scenarioRevision) return undefined;
        if (options?.onPhase) {
            options.onPhase('Updating map raster & building layers…');
            await new Promise<void>(resolve => setTimeout(resolve, 0));
        }
        options?.signal?.throwIfAborted();
        if (revision !== this.previewRevision || scenarioRev !== this.scenarioRevision) return undefined;
        if (onBaseline) {
            const baselineKey = `${localDateTime}|${hours}|${days}|${clusterToleranceDegrees}`;
            this.baselineQueryCache.set(baselineKey, result);
        }
        const raw = result.raster.features[0].properties?.[mode] as Float32Array;
        const maxMinutes = hours * 60;
        this.displayRange = [0, maxMinutes];
        this.lastPreview = {
            mode,
            bandKey: mode,
            rawValues: raw,
            bbox: result.raster.bbox as [number, number, number, number],
            gridSize: AREA_GRID_SIZE,
            buildingValues: new Map(result.buildings.map(b => [b.sourceId, mode === 'gross' ? b.grossMinutes : b.continuousMinutes])),
            windowMinutes: maxMinutes,
        };
        const metrics = this.refreshDisplayAndMetrics();
        const meanMin = metrics ? metrics.meanValue.toFixed(1) : '0.0';
        const graphNote = result.evaluatedSamples !== undefined && result.totalSamples !== undefined
            ? ` Direction graph: ${result.evaluatedSamples} GPU + ${result.cacheHits ?? 0} cached / ${result.totalSamples} samples.`
            : '';
        return `${mode === 'gross' ? 'Mean daily total' : 'Max daily continuous'} from ${localDateTime} (${MANHATTAN_TIME_ZONE}): `
            + `${days} d × ${hours} h/d (15-min steps), ROI mean ${meanMin} min, ${result.validMinutes} daylight min.${graphNote}`;
    }

    /**
     * Computes a 12-month representative profile (21st of each month, 30-min steps on a 128² grid)
     * for the active ROI and updates the linked monthly area & score charts.
     */
    public async computeMonthlyProfile(
        year: number,
        startClock: string,
        hours: number,
        options?: { signal?: AbortSignal; onProgress?: (month: number, total: number) => void },
    ): Promise<{ samples: MonthlyShadowSample[]; totalScore: number } | undefined> {
        // Every month uses the scene the profile started on; an edit during the run makes the profile stale.
        const scenarioRev = this.scenarioRevision;
        const scene = this.previewScene ??= prepareShadowScene(this.buildings, this.data.db.getWorkspaceConfiguration().crs, MANHATTAN_SHADOW_CRS);
        const profileGridSize = 128;
        const windowMinutes = hours * 60;
        const bands: (Float32Array | null)[] = [];
        for (let m = 1; m <= 12; m++) {
            options?.signal?.throwIfAborted();
            if (scenarioRev !== this.scenarioRevision) return undefined;
            options?.onProgress?.(m, 12);
            const monthStr = String(m).padStart(2, '0');
            const localStart = `${year}-${monthStr}-21T${startClock}`;
            try {
                const res = await computeAreaShadows(
                    scene.origin,
                    scene.triangles,
                    this.areaBounds,
                    localStart,
                    hours,
                    1,
                    {
                        signal: options?.signal,
                        center: MANHATTAN_CENTER,
                        metricCrs: MANHATTAN_SHADOW_CRS,
                        timeZone: MANHATTAN_TIME_ZONE,
                        gridSize: profileGridSize,
                        stepMinutes: 30,
                        clusterToleranceDegrees: 2,
                        cache: this.directionCache,
                        sceneKey: `rev${scenarioRev}:g${profileGridSize}`,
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
        if (scenarioRev !== this.scenarioRevision) return undefined;
        this.monthlyRawGrids = { gridSize: profileGridSize, windowMinutes, bands };
        return this.recomputeMonthlyFromRawGrids()!;
    }

    private recomputeMonthlyFromRawGrids(): { samples: MonthlyShadowSample[]; totalScore: number } | undefined {
        if (!this.monthlyRawGrids) return undefined;
        const { gridSize, windowMinutes, bands } = this.monthlyRawGrids;
        const mask = this.getRoiMask(gridSize);
        const areasM2 = bands.map((band) => (band ? computeRoiMetrics(band, mask, 'gross', windowMinutes).shadowedAreaM2 : 0));
        this.monthlyAreasM2 = areasM2;
        const scored = computeMonthlyScores(areasM2, this.monthlyWeights);
        this.onMonthlyChange?.(scored.samples, scored.totalScore);
        return scored;
    }

    public highlightBuildingSource(sourceId: string | null): void {
        this.map.highlightBuildingBySourceId(this.buildings, sourceId);
    }

    /**
     * Attributes ROI ground shadow to individual buildings using the exact ray-triangle
     * reference engine, colors buildings by attributed m², and returns ranked contributions.
     */
    public async computeRoiAttribution(
        localDateTime: string,
        hours: number,
        days: number,
        rule: AttributionRule = 'overlap',
        options?: {
            signal?: AbortSignal;
            onProgress?: (completed: number, total: number) => void;
            onPhase?: (message: string) => void;
        },
    ): Promise<SourceAttributionResult | undefined> {
        if (!this.roiPolygon) {
            throw new Error('Draw a Polygon or Rectangle ROI first to attribute shadows to buildings.');
        }
        const scenarioRev = this.scenarioRevision;
        const roi = this.roiPolygon;
        const scene = this.previewScene ??= prepareShadowScene(this.buildings, this.data.db.getWorkspaceConfiguration().crs, MANHATTAN_SHADOW_CRS);
        // Match the citywide shadow grid so small ROIs retain enough receiver samples
        // to identify the buildings responsible for their visible shadow.
        const gridSize = AREA_GRID_SIZE;
        const step = hours === 0 ? 1 : 30;
        const dailyInstants = buildDailySampleInstants(localDateTime, hours, days, step, MANHATTAN_TIME_ZONE);
        const dailyDirections = dailyInstants.map(day =>
            day.map(iso => gridSunDirection(iso, MANHATTAN_CENTER, MANHATTAN_SHADOW_CRS)));
        const grid = buildPreviewGrid(scene.origin, this.areaBounds, gridSize, MANHATTAN_SHADOW_CRS);
        const mask = this.getRoiMask(gridSize);
        const roiReceivers = grid.receivers.filter((_, idx) => mask.mask[idx] === 1);
        if (!roiReceivers.length) {
            throw new Error('The drawn ROI polygon contains no grid sample points. Draw a slightly larger region.');
        }
        // Subsample deterministically so interactive ROI ray tracing stays fast and non-blocking.
        const maxReceivers = 140;
        const stride = Math.max(1, Math.ceil(roiReceivers.length / maxReceivers));
        const sampledReceivers = stride === 1 ? roiReceivers : roiReceivers.filter((_, idx) => idx % stride === 0);
        const effectiveCellAreaM2 = mask.cellAreaM2 * (roiReceivers.length / sampledReceivers.length);
        const clusterToleranceDegrees = days > 31 ? 5 : days >= 2 ? 2 : 0;

        const result = await accumulateSourceAttributionAsync(
            sampledReceivers,
            scene.triangles,
            dailyDirections,
            step,
            effectiveCellAreaM2,
            {
                rule,
                clusterToleranceDegrees,
                signal: options?.signal,
                onProgress: options?.onProgress,
            },
        );
        if (options?.onPhase) {
            options.onPhase('Updating 3D building attribution colors…');
            await new Promise<void>(resolve => setTimeout(resolve, 0));
        }
        options?.signal?.throwIfAborted();
        if (scenarioRev !== this.scenarioRevision || roi !== this.roiPolygon) return undefined;
        const maxArea = result.contributions[0]?.weightedAreaM2 ?? 1;
        const valueMap = new Map(result.contributions.map((c) => [c.sourceId, c.weightedAreaM2]));
        this.map.showBuildingAttribution(this.buildings, valueMap, maxArea);
        return result;
    }

    private getRoiMask(gridSize: number): RoiMask {
        if (!this.roiMaskCache || this.roiMaskCache.gridSize !== gridSize) {
            this.roiMaskCache = {
                gridSize,
                mask: buildRoiMask(
                    this.areaBounds,
                    gridSize,
                    this.roiPolygon,
                    this.data.db.getWorkspaceConfiguration().crs,
                    MANHATTAN_SHADOW_CRS,
                ),
            };
        }
        return this.roiMaskCache.mask;
    }

    private refreshDisplayAndMetrics(): RoiMetrics | null {
        if (!this.lastPreview) {
            this.onMetricsChange?.(null, this.roiPolygon !== null);
            return null;
        }
        const mask = this.getRoiMask(this.lastPreview.gridSize);
        const metrics = computeRoiMetrics(
            this.lastPreview.rawValues,
            mask,
            this.lastPreview.mode,
            this.lastPreview.windowMinutes,
        );
        this.renderDisplayOnly();
        this.onMetricsChange?.(metrics, this.roiPolygon !== null);
        return metrics;
    }

    private renderDisplayOnly(): void {
        if (!this.lastPreview) return;
        const mask = this.maskDisplayToRoi && this.roiPolygon ? this.getRoiMask(this.lastPreview.gridSize) : null;
        const [minVal, maxVal] = this.displayRange;
        const displayBand = buildDisplayBand(this.lastPreview.rawValues, mask, minVal, maxVal);
        const raster: FeatureCollection<null> = {
            type: 'FeatureCollection',
            bbox: this.lastPreview.bbox,
            features: [{
                type: 'Feature',
                geometry: null,
                properties: {
                    rasterResX: this.lastPreview.gridSize,
                    rasterResY: this.lastPreview.gridSize,
                    [this.lastPreview.bandKey]: displayBand,
                },
            }],
        };
        this.map.showAccrualPreview(
            raster,
            this.buildings,
            this.lastPreview.buildingValues,
            this.lastPreview.bandKey,
            minVal,
            maxVal,
        );
    }
}
