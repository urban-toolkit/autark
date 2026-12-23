import type { FeatureCollection } from 'geojson';
import { createCoordinateTransform, indexFeatures, resolveBuildingParts } from '@urban-toolkit/autk-core';
import type { DrawTool } from '@urban-toolkit/autk-map';
import { ShadowsData } from './db';
import { ShadowsMap } from './map';
import { MANHATTAN_SHADOW_CRS } from './data';
import { ShadowQueries, type AreaOptions } from './app-analysis';
import { AREA_GRID_SIZE } from './compute-shadow';
import type { AttributionRule, SourceAttributionResult } from './compute-attribution';
import { buildingFootprint, totalMassingHeight, type MassingBlock } from '../../shared/building-massing';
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
    onDrawingError?: (error: unknown) => void;
    onRoiChange?: (ring: RoiPolygon | null) => void;
    onCameraEnd?: (cam: import('../../shared/camera-param').CameraPose) => void;
}

// Old links may contain an entire edit history. The inspector shows one current design per site.
function putEdit(proposal: Map<string, BuildingEdit>, edit: BuildingEdit) {
    const previous = proposal.get(edit.sourceId);
    if (previous?.kind === 'add' && edit.kind === 'demolish') {
        proposal.delete(edit.sourceId);
    } else if (previous && 'footprint' in previous && edit.kind === 'replace') {
        proposal.set(edit.sourceId, { ...edit, kind: previous.kind, footprint: previous.footprint });
    } else {
        proposal.set(edit.sourceId, edit);
    }
}

/** Owns application state and only publishes results for the current geometry. */
export class ShadowsApp {
    private readonly data = new ShadowsData();
    private map!: ShadowsMap;
    private baselineBuildings!: FeatureCollection;
    private buildings!: FeatureCollection;
    private buildingsById!: ReturnType<typeof indexFeatures<FeatureCollection>>;

    private setBuildings(collection: FeatureCollection): void {
        this.buildingsById = indexFeatures(collection);
        this.buildings = collection;
    }
    private areaBounds!: [number, number, number, number];
    private previewRevision = 0;
    private scenarioRevision = 0;
    private readonly queries = new ShadowQueries();
    private callbacks: AppCallbacks = {};
    private baselineQueryCache = new Map<string, AreaResult>();
    private scenarioEdits: BuildingEdit[] = [];
    private pendingLot?: { sourceId: string; blocks: MassingBlock[] };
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
    // The Overlap result at entry is the reference for unchanged buildings throughout an edit session.
    private impactReference?: SourceAttributionResult;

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
        legendContainer?: HTMLElement;
        onProgress: (message: string, note?: string) => void;
    }): Promise<void> {
        const collections = await this.data.load(args.onProgress);
        const { roads, areaBounds, baselineBuildings } = await this.data.studyArea(collections.buildings);
        this.areaBounds = areaBounds;
        this.baselineBuildings = baselineBuildings;
        this.setBuildings(baselineBuildings);
        args.onProgress('Initializing map…');
        this.map = new ShadowsMap(args.canvas, args.legendContainer, this.data.db.getWorkspaceConfiguration().crs);
        await this.map.init(
            this.data.db.getLayersMetadata(),
            (name) => this.data.db.getLayer(name),
            roads,
            this.buildings,
        );
        this.map.enableRoiDrawing(ring => this.finishDrawing(ring));
        this.map.onCameraEnd((cam) => this.callbacks.onCameraEnd?.(cam));
        this.map.onBuildingSelection(id => {
            const feature = id === null ? undefined : this.buildingsById.get(id);
            this.selectBuilding(feature ? String(feature.properties?.building_id ?? feature.id ?? '') || null : null);
        });
    }

    private finishDrawing(ring: RoiPolygon): void {
        const pending = this.pendingLot;
        if (!pending) {
            this.setRoiPolygon(ring);
            this.callbacks.onRoiChange?.(ring);
            return;
        }
        this.pendingLot = undefined;
        const { sourceId, blocks } = pending;
        try {
            this.addScenarioEdit({
                kind: 'redevelop', sourceId, footprint: ring, heightMeters: totalMassingHeight(blocks), blocks,
            });
        } catch (error) {
            this.callbacks.onDrawingError?.(error);
        }
    }

    public selectBuilding(sourceId: string | null): void {
        this.selectedBuildingSourceId = sourceId;
        this.syncImpactHighlights();
        this.callbacks.onScenarioChange?.(this.scenarioEdits, sourceId, false);
    }

    public setCallbacks(callbacks: AppCallbacks): void {
        this.callbacks = callbacks;
    }

    public setCamera(cam: import('../../shared/camera-param').CameraPose | null): void {
        this.map.setCamera(cam);
    }

    public setRoiTool(tool: DrawTool): void {
        this.pendingLot = undefined;
        this.map.setBuildingPicking(false);
        this.map.setRoiTool(tool);
    }

    public startVacantLotDraw(blocks: readonly MassingBlock[]): void {
        const sourceId = this.selectedBuildingSourceId;
        if (!sourceId || !this.scenarioEdits.some(edit => edit.sourceId === sourceId && edit.kind === 'demolish')) {
            throw new Error('Select a cleared site first.');
        }
        this.pendingLot = { sourceId, blocks: blocks.map(b => ({ ...b })) };
        this.map.setBuildingPicking(false);
        this.map.setRoiTool('polygon');
    }

    public setBuildingEditPickMode(enabled: boolean): void {
        this.pendingLot = undefined;
        this.map.setRoiTool('none');
        this.map.setBuildingPicking(enabled);
    }

    public setImpactReference(result: SourceAttributionResult | undefined): void {
        this.impactReference = result;
        if (!result && this.selectedBuildingSourceId) this.selectBuilding(null);
        else this.syncImpactHighlights();
    }

    private originalBuilding(sourceId: string) {
        return this.baselineBuildings.features.find(f => String(f.properties?.building_id ?? f.id) === sourceId);
    }

    private syncImpactHighlights(): void {
        const ids = new Set<string>();
        if (this.impactReference) {
            for (const edit of this.scenarioEdits) {
                if (edit.kind !== 'demolish') ids.add(edit.sourceId);
            }
            if (this.selectedBuildingSourceId) ids.add(this.selectedBuildingSourceId);
        }
        this.map.highlightBuildingSources(this.buildings, ids);
        const selected = this.selectedBuildingSourceId;
        const cleared = selected && this.scenarioEdits.some(e => e.sourceId === selected && e.kind === 'demolish');
        const original = cleared && this.originalBuilding(selected);
        const rings: RoiPolygon[] = [];
        if (original) {
            const toGeographic = createCoordinateTransform(this.data.db.getWorkspaceConfiguration().crs, 'EPSG:4326');
            for (const polygon of buildingFootprint(original)) {
                for (const ring of polygon) rings.push(ring.map(point => toGeographic(point) as [number, number]));
            }
        }
        this.map.showClearedSite(rings);
    }

    public getSelectedBuildingSourceId(): string | null {
        return this.selectedBuildingSourceId;
    }

    public getSelectedBuildingHeight(): number | null {
        if (!this.selectedBuildingSourceId) return null;
        const feature = this.buildings.features.find(
            (f) => String(f.properties?.building_id ?? f.id ?? '') === this.selectedBuildingSourceId,
        );
        if (!feature) return null;
        const heights = resolveBuildingParts(feature).map(({ wall }) => wall.status === 'valid' ? wall.topMeters : 0);
        const top = Math.max(0, ...heights);
        return top > 0 ? Math.round(top) : null;
    }

    public removeScenarioEdit(sourceId: string): void {
        const next = this.scenarioEdits.filter(edit => edit.sourceId !== sourceId);
        if (next.length !== this.scenarioEdits.length) this.commitScenario(next);
    }

    public addScenarioEdit(edit: BuildingEdit): void {
        const proposal = new Map(this.scenarioEdits.map(item => [item.sourceId, item]));
        putEdit(proposal, structuredClone(edit));
        const vacant = proposal.get(edit.sourceId)?.kind === 'demolish';
        this.commitScenario([...proposal.values()], vacant ? edit.sourceId : null);
    }

    /** Validate the full proposal before replacing the scene or invalidating its results. */
    private commitScenario(edits: BuildingEdit[], selected: string | null = null): void {
        const buildings = edits.length
            ? applyScenarioEdits(this.baselineBuildings, edits, this.data.db.getWorkspaceConfiguration().crs)
            : this.baselineBuildings;
        this.map.updateBuildingsGeometry(buildings);
        this.scenarioEdits = edits;
        this.scenarioRevision++;
        this.setBuildings(buildings);
        this.queries.invalidateProposal();
        this.lastScenarioDiff = undefined;
        this.lastPreview = undefined;
        this.clearMonthlyProfile();
        this.selectedBuildingSourceId = selected;
        this.pendingLot = undefined;
        if (this.impactReference) {
            this.showBuildingAttribution(this.impactReference);
            this.syncImpactHighlights();
            this.map.setBuildingPicking(true);
        }
        this.callbacks.onScenarioChange?.(edits, selected, true);
    }

    /** Restore valid sites and replay older links that refer to a previous addition. */
    public setScenarioEdits(edits: readonly BuildingEdit[]): {
        applied: readonly BuildingEdit[];
        skippedIds: string[];
    } {
        const knownIds = new Set(
            this.baselineBuildings.features.map((f) => String(f.properties?.building_id ?? f.id ?? '')),
        );
        const validEdits = new Map<string, BuildingEdit>();
        const skippedIds: string[] = [];
        for (const edit of edits) {
            if (edit.kind === 'add' || knownIds.has(edit.sourceId)) {
                putEdit(validEdits, edit);
                if (edit.kind === 'add') knownIds.add(edit.sourceId);
                if (edit.kind === 'demolish') knownIds.delete(edit.sourceId);
            } else {
                skippedIds.push(edit.sourceId);
            }
        }
        this.commitScenario(structuredClone([...validEdits.values()]));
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

    /** Restore the existing comparison when returning to Impact after a city preview. */
    public showScenarioDisplay(): boolean {
        const diff = this.lastScenarioDiff;
        if (!diff) return false;
        this.map.showScenarioDiff(diff.raster, diff.removedMax, diff.addedMax, diff.mode);
        return true;
    }

    /** Updates the independent blue (removed) and red (added) impact color scales. */
    public setScenarioDisplayRange(removedMax: number, addedMax: number): void {
        if (!this.lastScenarioDiff) return;
        this.lastScenarioDiff.removedMax = Math.max(1e-3, removedMax);
        this.lastScenarioDiff.addedMax = Math.max(1e-3, addedMax);
        this.showScenarioDisplay();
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

    public getPreviewDisplayRange() {
        if (!this.lastPreview) return undefined;
        const [min, max] = this.displayRange;
        return { min, max, minutes: this.lastPreview.windowMinutes };
    }

    /** Updates the visual display range `[min, max]` without re-running GPU or altering ROI statistics. */
    public setDisplayRange(minValue: number, maxValue: number): void {
        this.displayRange = [Math.max(0, minValue), Math.max(minValue, maxValue)];
        this.renderDisplayOnly();
    }

    /** Controls whether the map overlay is masked to the selected polygon (Local) or shown citywide (City). */
    public setAreaMaskActive(active: boolean): boolean {
        this.maskDisplayToRoi = active;
        if (!this.lastPreview) {
            if (this.lastScenarioDiff) this.map.clearScenarioDiff();
            this.map.clearBuildingAttribution();
            return false;
        }
        this.renderDisplayOnly();
        return true;
    }

    /** A new scene, year or daily window requires new samples. ROI and weights reuse them. */
    public clearMonthlyProfile(): void {
        this.monthlyRawGrids = undefined;
        this.monthlyAreasM2 = undefined;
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
        this.lastScenarioDiff = undefined;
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
        this.map.highlightBuildingSources(this.buildings, new Set(sourceId ? [sourceId] : []));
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
        return result;
    }

    /** Reuse an attribution when the user changes views without running another ray query. */
    public showBuildingAttribution(result: SourceAttributionResult): void {
        const maxArea = result.contributions[0]?.weightedAreaM2 ?? 1;
        const valueMap = new Map(result.contributions.map((c) => [c.sourceId, c.weightedAreaM2]));
        this.map.showBuildingAttribution(this.buildings, valueMap, maxArea);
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
