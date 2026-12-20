import type { FeatureCollection } from 'geojson';
import type { DrawTool } from '@urban-toolkit/autk-map';
import { ShadowsData } from './db';
import { ShadowsMap } from './map';
import { MANHATTAN_SHADOW_CRS } from './data';
import { ShadowQueries, type AreaOptions } from './app-analysis';
import { AREA_GRID_SIZE } from './compute-shadow';
import type { AttributionRule, SourceAttributionResult } from './compute-attribution';
import { totalMassingHeight, type MassingBlock } from '../../shared/building-massing';
import { applyScenarioEdits, type BuildingEdit, type ScenarioDiffMetrics } from './scenario';
import {
    buildRoiMask,
    computeMonthlyScores,
    computeRoiMetrics,
    DEFAULT_MONTHLY_WEIGHTS,
    type MonthlyShadowSample,
    type RoiMask,
    type RoiMetrics,
    type RoiPolygon,
    type ShadowMetricMode,
} from './metrics';

import {
    buildPreview,
    compareBands,
    describePreview,
    previewRaster,
    type AreaResult,
    type CachedPreview,
} from './app-results';

interface AppCallbacks {
    onMetricsChange?: (metrics: RoiMetrics | null, hasRoi: boolean) => void;
    onMonthlyChange?: (samples: MonthlyShadowSample[], totalScore: number) => void;
    onScenarioChange?: (
        edits: readonly BuildingEdit[],
        selectedSourceId: string | null,
        geometryChanged: boolean,
    ) => void;
    onRoiChange?: (ring: RoiPolygon | null) => void;
    onCameraEnd?: (cam: import('../../shared/camera-param').CameraPose) => void;
}

/** Owns application state and only publishes results for the current geometry. */
export class ShadowsApp {
    private readonly data = new ShadowsData();
    private map!: ShadowsMap;
    private baselineBuildings!: FeatureCollection;
    private buildings!: FeatureCollection;
    private areaBounds!: [number, number, number, number];
    private previewRevision = 0;
    private scenarioRevision = 0;
    private readonly queries = new ShadowQueries();
    private callbacks: AppCallbacks = {};
    private baselineQueryCache = new Map<string, AreaResult>();
    private scenarioEdits: BuildingEdit[] = [];
    private pendingLotBlocks?: MassingBlock[];
    private roiPolygon: RoiPolygon | null = null;
    private maskDisplayToRoi = true;
    private roiMaskCache?: { gridSize: number; mask: RoiMask };
    private lastPreview?: CachedPreview;
    private lastScenarioDiff?: ReturnType<typeof compareBands>['overlay'];
    private displayRange: [number, number] = [0, 60];
    private monthlyRawGrids?: { gridSize: number; windowMinutes: number; bands: (Float32Array | null)[] };
    private monthlyAreasM2?: number[];
    private monthlyWeights: number[] = [...DEFAULT_MONTHLY_WEIGHTS];
    private selectedBuildingSourceId: string | null = null;

    public disposeAnalysis(): void {
        this.queries.dispose();
        this.baselineQueryCache.clear();
    }

    private activeScene() {
        return this.queries.scene(
            this.buildings,
            this.data.db.getWorkspaceConfiguration().crs,
            this.scenarioEdits.length ? this.scenarioRevision : 0,
        );
    }

    private rememberBaseline(key: string, result: AreaResult) {
        if (!this.baselineQueryCache.has(key) && this.baselineQueryCache.size >= 8) {
            const oldest = this.baselineQueryCache.keys().next().value;
            if (oldest !== undefined) this.baselineQueryCache.delete(oldest);
        }
        this.baselineQueryCache.set(key, result);
    }

    public async init(args: {
        canvas: HTMLCanvasElement;
        onProgress: (message: string, note?: string) => void;
    }): Promise<void> {
        const collections = await this.data.load(args.onProgress);
        const { roads, areaBounds, baselineBuildings } = await this.data.studyArea(collections.buildings);
        this.areaBounds = areaBounds;
        this.baselineBuildings = baselineBuildings;
        this.buildings = baselineBuildings;
        args.onProgress('Initializing map…');
        this.map = new ShadowsMap(args.canvas);
        await this.map.init(
            this.data.db.getLayersMetadata(),
            (name) => this.data.db.getLayer(name),
            roads,
            this.buildings,
        );
        this.map.enableRoiDrawing((ring) => {
            const blocks = this.pendingLotBlocks;
            if (blocks) {
                this.pendingLotBlocks = undefined;
                const occupied = new Set(this.buildings.features.map((f) => String(f.properties?.building_id ?? f.id)));
                for (const edit of this.scenarioEdits) occupied.add(edit.sourceId);
                let tower = 1;
                while (occupied.has(`proposed-tower-${tower}`)) tower++;
                this.addScenarioEdit({
                    kind: 'add',
                    sourceId: `proposed-tower-${tower}`,
                    footprint: ring,
                    heightMeters: totalMassingHeight(blocks),
                    blocks,
                });
            } else {
                this.setRoiPolygon(ring);
                this.callbacks.onRoiChange?.(ring);
            }
        });
        this.map.onCameraEnd((cam) => this.callbacks.onCameraEnd?.(cam));
        this.map.onBuildingSelection((index) => {
            if (index === null) {
                this.selectedBuildingSourceId = null;
            } else {
                const feature = this.buildings.features[index];
                this.selectedBuildingSourceId = feature
                    ? String(feature.properties?.building_id ?? feature.id ?? '')
                    : null;
            }
            this.map.highlightBuilding(index);
            this.callbacks.onScenarioChange?.(this.scenarioEdits, this.selectedBuildingSourceId, false);
        });
    }

    public setCallbacks(callbacks: AppCallbacks): void {
        this.callbacks = callbacks;
    }

    public setCamera(cam: import('../../shared/camera-param').CameraPose | null): void {
        this.map.setCamera(cam);
    }

    public setRoiTool(tool: DrawTool): void {
        this.pendingLotBlocks = undefined;
        this.map.setBuildingPicking(false);
        this.map.setRoiTool(tool);
    }

    public startVacantLotDraw(blocks: readonly MassingBlock[]): void {
        this.pendingLotBlocks = blocks.map((b) => ({ ...b }));
        this.map.setBuildingPicking(false);
        this.map.setRoiTool('polygon');
    }

    public setBuildingEditPickMode(enabled: boolean): void {
        this.pendingLotBlocks = undefined;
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
        this.commitScenario([...this.scenarioEdits, structuredClone(edit)]);
    }

    /** Validate the full proposal before replacing the scene or invalidating its results. */
    private commitScenario(edits: BuildingEdit[]): void {
        const buildings = edits.length
            ? applyScenarioEdits(this.baselineBuildings, edits, this.data.db.getWorkspaceConfiguration().crs)
            : this.baselineBuildings;
        this.map.updateBuildingsGeometry(buildings);
        this.scenarioEdits = edits;
        this.scenarioRevision++;
        this.buildings = buildings;
        this.queries.invalidateProposal();
        this.lastScenarioDiff = undefined;
        this.lastPreview = undefined;
        this.monthlyRawGrids = undefined;
        this.monthlyAreasM2 = undefined;
        this.selectedBuildingSourceId = null;
        this.callbacks.onScenarioChange?.(edits, null, true);
    }

    /**
     * Replaces the scenario edit list, filtering out `demolish` and `replace` targets
     * that do not exist in the loaded baseline buildings.
     */
    public setScenarioEdits(edits: readonly BuildingEdit[]): {
        applied: readonly BuildingEdit[];
        skippedIds: string[];
    } {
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
        this.commitScenario(structuredClone(validEdits));
        return { applied: this.scenarioEdits, skippedIds };
    }

    public resetScenarioEdits(): void {
        if (this.scenarioEdits.length) this.commitScenario([]);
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
        const isInstant = mode === 'instant';
        const effectiveHours = isInstant ? 0 : hours;
        const effectiveDays = isInstant ? 1 : days;
        const period = { localDateTime, hours: effectiveHours, days: effectiveDays };
        const baselineKey = JSON.stringify(period);
        const run = (stage: 'baseline' | 'proposed') => {
            const baseline = stage === 'baseline';
            const sceneRevision = baseline ? 0 : capturedScenarioRev;
            const scene = this.queries.scene(
                baseline ? this.baselineBuildings : this.buildings,
                workspaceCrs,
                sceneRevision,
            );
            return this.queries.area(scene, sceneRevision, this.areaBounds, period, {
                signal: options?.signal,
                onPhase: options?.onPhase,
                onProgress: (c, t) => options?.onProgress?.(stage, c, t),
            });
        };
        let baselineRes = this.baselineQueryCache.get(baselineKey);
        if (!baselineRes) {
            baselineRes = await run('baseline');
            if (revision !== this.previewRevision || capturedScenarioRev !== this.scenarioRevision) return undefined;
            this.rememberBaseline(baselineKey, baselineRes);
        }
        const proposedRes = this.scenarioEdits.length ? await run('proposed') : baselineRes;
        if (revision !== this.previewRevision || capturedScenarioRev !== this.scenarioRevision) return undefined;

        if (options?.onPhase) {
            options.onPhase('Updating scenario difference overlay & metrics…');
            await new Promise<void>((resolve) => setTimeout(resolve, 0));
        }
        options?.signal?.throwIfAborted();
        if (revision !== this.previewRevision || capturedScenarioRev !== this.scenarioRevision) return undefined;
        const { overlay, metrics } = compareBands(
            baselineRes,
            proposedRes,
            this.getRoiMask(AREA_GRID_SIZE),
            this.roiPolygon !== null,
            mode,
            effectiveHours,
        );
        this.lastScenarioDiff = overlay;
        this.map.showScenarioDiff(overlay.raster, overlay.removedMax, overlay.addedMax, overlay.mode);
        return metrics;
    }

    /** The color scale of the comparison on the map, or undefined when none is shown. */
    public getScenarioDisplayRange(): { removedMax: number; addedMax: number } | undefined {
        return (
            this.lastScenarioDiff && {
                removedMax: this.lastScenarioDiff.removedMax,
                addedMax: this.lastScenarioDiff.addedMax,
            }
        );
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
        if (this.lastScenarioDiff) {
            this.lastScenarioDiff = undefined;
            this.map.clearScenarioDiff();
        }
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
        this.monthlyWeights = weights.slice(0, 12).map((w) => (Number.isFinite(w) ? Math.max(-1, Math.min(1, w)) : 0));
        if (this.monthlyAreasM2) {
            const { samples, totalScore } = computeMonthlyScores(this.monthlyAreasM2, this.monthlyWeights);
            this.callbacks.onMonthlyChange?.(samples, totalScore);
        }
    }

    public getMonthlyWeights(): readonly number[] {
        return this.monthlyWeights;
    }

    public async showAccrualPreview(
        localDateTime: string,
        hours: number,
        days: number,
        mode: 'gross' | 'continuous',
        options?: Pick<AreaOptions, 'signal' | 'onProgress' | 'onPhase' | 'method'>,
    ): Promise<string | undefined> {
        const revision = ++this.previewRevision;
        // The scene this run computes; an edit during the run makes its result stale.
        const scenarioRev = this.scenarioRevision;
        const onBaseline = this.scenarioEdits.length === 0;
        const period = { localDateTime, hours, days };
        const result = await this.queries.area(
            this.activeScene(),
            onBaseline ? 0 : scenarioRev,
            this.areaBounds,
            period,
            options,
        );
        if (revision !== this.previewRevision || scenarioRev !== this.scenarioRevision) return undefined;
        if (options?.onPhase) {
            options.onPhase('Updating map raster & building layers…');
            await new Promise<void>((resolve) => setTimeout(resolve, 0));
        }
        options?.signal?.throwIfAborted();
        if (revision !== this.previewRevision || scenarioRev !== this.scenarioRevision) return undefined;
        if (onBaseline && options?.method !== 'forward') {
            this.rememberBaseline(JSON.stringify(period), result);
        }
        this.lastPreview = buildPreview(result, mode, hours);
        this.displayRange = [0, this.lastPreview.windowMinutes];
        return describePreview(result, this.refreshDisplayAndMetrics(), mode, period);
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
        const isCurrent = () => scenarioRev === this.scenarioRevision;
        const grids = await this.queries.monthly(
            this.activeScene(),
            this.scenarioEdits.length ? scenarioRev : 0,
            this.areaBounds,
            year,
            startClock,
            hours,
            isCurrent,
            options,
        );
        if (!grids || !isCurrent()) return undefined;
        this.monthlyRawGrids = grids;
        return this.recomputeMonthlyFromRawGrids()!;
    }

    private recomputeMonthlyFromRawGrids(): { samples: MonthlyShadowSample[]; totalScore: number } | undefined {
        if (!this.monthlyRawGrids) return undefined;
        const { gridSize, windowMinutes, bands } = this.monthlyRawGrids;
        const mask = this.getRoiMask(gridSize);
        const areasM2 = bands.map((band) =>
            band ? computeRoiMetrics(band, mask, 'gross', windowMinutes).shadowedAreaM2 : 0,
        );
        this.monthlyAreasM2 = areasM2;
        const scored = computeMonthlyScores(areasM2, this.monthlyWeights);
        this.callbacks.onMonthlyChange?.(scored.samples, scored.totalScore);
        return scored;
    }

    public highlightBuildingSource(sourceId: string | null): void {
        this.map.highlightBuildingBySourceId(this.buildings, sourceId);
    }

    /** Rank casting buildings using GPU ray queries over sampled ground cells. */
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
        const result = await this.queries.attribution(
            this.activeScene(),
            this.areaBounds,
            this.getRoiMask(AREA_GRID_SIZE),
            { localDateTime, hours, days },
            rule,
            options,
        );
        if (options?.onPhase) {
            options.onPhase('Updating 3D building attribution colors…');
            await new Promise<void>((resolve) => setTimeout(resolve, 0));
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
            this.callbacks.onMetricsChange?.(null, this.roiPolygon !== null);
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
        this.callbacks.onMetricsChange?.(metrics, this.roiPolygon !== null);
        return metrics;
    }

    private renderDisplayOnly(): void {
        if (!this.lastPreview) return;
        const mask = this.maskDisplayToRoi && this.roiPolygon ? this.getRoiMask(this.lastPreview.gridSize) : null;
        const [minVal, maxVal] = this.displayRange;
        const raster = previewRaster(this.lastPreview, mask, this.displayRange);
        this.map.showAccrualPreview(
            raster,
            this.buildings,
            this.lastPreview.buildingValues,
            this.lastPreview.mode,
            minVal,
            maxVal,
        );
    }
}
