import { pointInGeometry } from '@urban-toolkit/autk-core';
import type { AutkId, Ring } from '@urban-toolkit/autk-core';
import { linked } from '@urban-toolkit/autk-ui';
import {
    DATASET_DIRECTORY,
    DEFAULT_BIN_BY_RESOLUTION,
    DEFAULT_RESOLUTION,
    MANIFEST_RELATIVE_PATH,
    RESOLUTION_BIN_COUNT,
} from './config';
import type { PulseResolution } from './config';
import {
    fetchEventsCsvText,
    fetchManifest,
    fetchPulseDataset,
    pulsesToFeatureCollection,
    resolveAssetUrl,
} from './data';
import type {
    DatasetManifest,
    HeatmapManifestConfig,
    PulseRecord,
    UrbanPulseManifest,
} from './data';
import { LatestBinRequester, UrbanPulseHeatmapEngine } from './heatmap';
import type { HeatmapBinKey, HeatmapBuildResult } from './heatmap';
import { UrbanPulseMap } from './map';
import type { MapAdapter } from './map';
import { PulseIndex, replaceDatasetSelection } from './selection';
import { searchSimilarPulses } from './similarity';
import type { SimilarityCityScope, SimilaritySearchResult } from './similarity';

export interface ViewOverlaySnapshot {
    datasetId: string;
    available: boolean;
    disabledReason?: string;
    visible: boolean;
    busy: boolean;
    displayedBin?: HeatmapBinKey;
    requestedBin: HeatmapBinKey;
    eventCount?: number;
    durationMs?: number;
    errorMessage?: string;
    stale: boolean;
}

export interface UrbanPulseViewModel {
    dataset: DatasetManifest;
    pulses: PulseRecord[];
    map: MapAdapter;
    requester: LatestBinRequester<HeatmapBuildResult>;
    overlay: ViewOverlaySnapshot;
}

export type InteractionSource =
    | 'map'
    | 'rank:hour'
    | 'rank:dayOfWeek'
    | 'rank:month'
    | 'similarity'
    | 'beat'
    | 'ui';

export interface UrbanPulseStateSnapshot {
    resolution: PulseResolution;
    bin: number;
    availableResolutions: PulseResolution[];
    heatmapConfig: HeatmapManifestConfig;
    selectedPulseIds: Set<string>;
    overviewPulseIds: Set<string>;
    overviewFilterActive: boolean;
    similarityFilterActive: boolean;
    selectionSource: InteractionSource | undefined;
    hoveredPulseId: string | undefined;
    searchReferenceIds: Set<string>;
    useRawBeatValues: boolean;
    similarityCityScope?: SimilarityCityScope;
    similarityResult: SimilaritySearchResult | undefined;
    allPulses: PulseRecord[];
    datasetLabels: Map<string, string>;
    views: Array<{
        dataset: DatasetManifest;
        pulses: PulseRecord[];
        overlay: ViewOverlaySnapshot;
        basemapAvailable: boolean;
    }>;
}

export type UrbanPulseListener = (snapshot: UrbanPulseStateSnapshot) => void;
export type UrbanPulseHoverListener = (pulseId: string | undefined, source: InteractionSource | undefined) => void;

export interface UrbanPulseInitParams {
    canvases: [HTMLCanvasElement, HTMLCanvasElement];
    baseUrl?: string;
    onProgress?: (message: string, note?: string) => void;
    createMap?: (canvas: HTMLCanvasElement, index: number) => MapAdapter;
    heatmapEngine?: UrbanPulseHeatmapEngine;
}

export class UrbanPulseApp {
    private manifest!: UrbanPulseManifest;
    private heatmapEngine!: UrbanPulseHeatmapEngine;
    private views: UrbanPulseViewModel[] = [];
    public pulseIndex = new PulseIndex([]);
    private resolution: PulseResolution = DEFAULT_RESOLUTION;
    private bin = DEFAULT_BIN_BY_RESOLUTION[DEFAULT_RESOLUTION];
    private selectedPulseIds = new Set<string>();
    private overviewPulseIds = new Set<string>();
    private overviewFilterActive = false;
    private similarityFilterActive = false;
    private selectionSource: InteractionSource | undefined;
    private readonly hoverLink = linked<string | undefined>({ initial: undefined, equals: Object.is });
    private cameraEndHandler?: (datasetIndex: number, cam: import('../shared/camera-param').CameraPose) => void;
    private regionsChangeHandler?: (datasetIndex: number, rings: readonly Ring[]) => void;
    private lastHoverSource: InteractionSource | undefined;
    private searchReferenceIds = new Set<string>();
    private useRawBeatValues = false;
    private similarityCityScope: SimilarityCityScope = 'both';
    private readonly listeners = new Set<UrbanPulseListener>();
    private readonly hoverDisposers = new Set<() => void>();
    private nextHoverListenerId = 1;
    private disposed = false;

    constructor() {
        this.hoverDisposers.add(this.hoverLink.connect('map', () => this.syncMapHover(), { replay: false }));
    }

    public async init({
        canvases,
        baseUrl = import.meta.env.BASE_URL,
        onProgress,
        createMap = (canvas, index) => new UrbanPulseMap(canvas, index === 1),
        heatmapEngine,
    }: UrbanPulseInitParams): Promise<void> {
        onProgress?.('Loading datasets…');
        const dataUrl = resolveAssetUrl(baseUrl, DATASET_DIRECTORY);
        this.manifest = await fetchManifest(baseUrl, MANIFEST_RELATIVE_PATH);
        const primaryDatasets = this.manifest.datasets.slice(0, 2);

        this.heatmapEngine = heatmapEngine ?? new UrbanPulseHeatmapEngine(this.manifest.heatmap);

        onProgress?.('Checking pulse data…');
        const pulseSets = await Promise.all(
            primaryDatasets.map((dataset) => fetchPulseDataset(dataUrl, dataset)),
        );

        const initialKey: HeatmapBinKey = { resolution: this.resolution, bin: this.bin };

        onProgress?.('Preparing maps…');
        this.views = [];
        this.pulseIndex = new PulseIndex(pulseSets.flat());

        for (let i = 0; i < primaryDatasets.length; i++) {
            const dataset = primaryDatasets[i];
            const pulses = pulseSets[i];
            const map = createMap(canvases[i], i);
            await map.init(dataset, pulsesToFeatureCollection(pulses), this.manifest.heatmap);

            const overlay: ViewOverlaySnapshot = {
                datasetId: dataset.id,
                available: false,
                visible: true,
                busy: false,
                requestedBin: initialKey,
                stale: false,
            };

            const requester = new LatestBinRequester<HeatmapBuildResult>(
                (key) => this.heatmapEngine.buildBinHeatmap(dataset.id, key.resolution, key.bin),
                {
                    onBusyChange: (busy) => {
                        overlay.busy = busy;
                        this.emit();
                    },
                    onApplied: (result) => {
                        map.applyHeatmap(result.raster);
                        overlay.displayedBin = { resolution: result.resolution, bin: result.bin };
                        overlay.eventCount = result.eventCount;
                        overlay.durationMs = result.durationMs;
                        overlay.errorMessage = undefined;
                        overlay.stale = false;
                        this.emit();
                    },
                    onError: (error, requested) => {
                        overlay.errorMessage = error.message;
                        overlay.requestedBin = requested;
                        overlay.stale = Boolean(
                            overlay.displayedBin
                            && (overlay.displayedBin.resolution !== requested.resolution
                                || overlay.displayedBin.bin !== requested.bin),
                        );
                        this.emit();
                    },
                },
            );

            map.onSelection((ids) => {
                this.handleMapSelection(dataset.id, ids);
            });
            map.onHover((ids) => {
                this.setHoveredPulse(this.pulseIndex.pulseIds(ids)[0], 'map');
            });
            const datasetIndex = this.views.length;
            map.onRegionsChanged((rings) => {
                this.handleRegionsChanged(dataset.id, rings);
                this.regionsChangeHandler?.(datasetIndex, rings);
            });
            map.onCameraEnd?.((cam) => {
                this.cameraEndHandler?.(datasetIndex, cam);
            });

            this.views.push({
                dataset,
                pulses,
                map,
                requester,
                overlay,
            });
        }

        // Map interactions define the similarity query independently of result selection.
        this.searchReferenceIds.clear();

        onProgress?.('Loading events…');
        for (const view of this.views) {
            try {
                const csvText = await fetchEventsCsvText(dataUrl, view.dataset);
                const state = await this.heatmapEngine.loadDatasetEvents(view.dataset, csvText);
                view.overlay.available = state.available;
                view.overlay.disabledReason = state.disabledReason;
            } catch (error) {
                const reason = error instanceof Error ? error.message : String(error);
                const state = this.heatmapEngine.markDatasetUnavailable(view.dataset.id, reason);
                view.overlay.available = state.available;
                view.overlay.disabledReason = state.disabledReason;
            }
        }

        onProgress?.('Building heatmaps…');
        await Promise.all(
            this.views.map(async (view) => {
                if (!view.overlay.available) return;
                try {
                    const result = await this.heatmapEngine.buildBinHeatmap(
                        view.dataset.id,
                        this.resolution,
                        this.bin,
                    );
                    view.map.applyHeatmap(result.raster);
                    view.overlay.displayedBin = { resolution: result.resolution, bin: result.bin };
                    view.overlay.eventCount = result.eventCount;
                    view.overlay.durationMs = result.durationMs;
                    view.overlay.stale = false;
                } catch (error) {
                    view.overlay.errorMessage = error instanceof Error ? error.message : String(error);
                }
            }),
        );

        this.emit();
    }

    public subscribe(listener: UrbanPulseListener): () => void {
        this.listeners.add(listener);
        listener(this.getSnapshot());
        return () => {
            this.listeners.delete(listener);
        };
    }

    public subscribeHover(listener: UrbanPulseHoverListener): () => void {
        const id = Symbol(`hover:${this.nextHoverListenerId++}`);
        const disconnect = this.hoverLink.connect(id, (pulseId) => listener(pulseId, this.lastHoverSource), { replay: false });
        const dispose = () => {
            disconnect();
            this.hoverDisposers.delete(dispose);
        };
        this.hoverDisposers.add(dispose);
        return dispose;
    }

    public getSnapshot(): UrbanPulseStateSnapshot {
        const allPulses = this.views.flatMap((v) => v.pulses);
        const datasetLabels = new Map(this.views.map((v) => [v.dataset.id, v.dataset.shortLabel]));
        const similarityResult = this.computeCurrentSimilarity();

        return {
            resolution: this.resolution,
            bin: this.bin,
            availableResolutions: this.getAvailableResolutions(),
            heatmapConfig: this.manifest.heatmap,
            selectedPulseIds: new Set(this.selectedPulseIds),
            overviewPulseIds: new Set(this.overviewPulseIds),
            overviewFilterActive: this.overviewFilterActive,
            similarityFilterActive: this.similarityFilterActive,
            selectionSource: this.selectionSource,
            hoveredPulseId: this.hoverLink.value,
            searchReferenceIds: new Set(this.searchReferenceIds),
            useRawBeatValues: this.useRawBeatValues,
            similarityCityScope: this.similarityCityScope,
            similarityResult,
            allPulses,
            datasetLabels,
            views: this.views.map((view) => ({
                dataset: view.dataset,
                pulses: view.pulses,
                overlay: { ...view.overlay },
                basemapAvailable: view.map.hasBasemap(),
            })),
        };
    }

    public setResolution(resolution: PulseResolution): void {
        if (this.disposed || resolution === this.resolution) return;
        this.resolution = resolution;
        this.bin = DEFAULT_BIN_BY_RESOLUTION[resolution];
        this.requestHeatmapsForCurrentBin();
        this.emit();
    }

    public setBin(bin: number): void {
        if (this.disposed) return;
        const maxBins = RESOLUTION_BIN_COUNT[this.resolution];
        const clamped = ((Math.trunc(bin) % maxBins) + maxBins) % maxBins;
        if (clamped === this.bin) return;
        this.bin = clamped;
        this.requestHeatmapsForCurrentBin();
        this.emit();
    }

    public stepBin(delta: number): void {
        this.setBin(this.bin + delta);
    }

    public setUseRawBeatValues(useRaw: boolean): void {
        if (this.disposed || this.useRawBeatValues === useRaw) return;
        this.useRawBeatValues = useRaw;
        this.emit();
    }

    public setSelection(pulseIds: Iterable<string>, source: InteractionSource = 'ui', brushActive?: boolean): void {
        if (this.disposed) return;
        const next = new Set<string>();
        for (const id of pulseIds) {
            if (this.pulseIndex.get(id)) next.add(id);
        }
        if (source.startsWith('rank:')) {
            this.overviewFilterActive = brushActive ?? next.size > 0;
            this.overviewPulseIds = this.overviewFilterActive ? next : new Set();
            // A changed upstream filter invalidates the downstream brush and its coordinates.
            this.similarityFilterActive = false;
            this.selectedPulseIds = new Set(this.overviewPulseIds);
        } else if (source === 'similarity') {
            this.similarityFilterActive = brushActive ?? next.size > 0;
            this.selectedPulseIds = this.similarityFilterActive
                ? new Set([...next].filter(id => !this.overviewFilterActive || this.overviewPulseIds.has(id)))
                : new Set(this.overviewFilterActive ? this.overviewPulseIds : []);
        } else {
            this.similarityFilterActive = false;
            this.selectedPulseIds = new Set([...next].filter(id => !this.overviewFilterActive || this.overviewPulseIds.has(id)));
        }
        this.selectionSource = source;
        this.syncMapVisibility();
        this.emit();
    }

    public togglePulseSelection(pulseId: string): void {
        if (this.disposed || !this.pulseIndex.get(pulseId)
            || (this.overviewFilterActive && !this.overviewPulseIds.has(pulseId))) return;
        this.similarityFilterActive = false;
        if (this.selectedPulseIds.has(pulseId)) {
            this.selectedPulseIds.delete(pulseId);
        } else {
            this.selectedPulseIds.add(pulseId);
        }
        this.selectionSource = 'ui';
        this.syncMapVisibility();
        this.emit();
    }

    public clearSelection(): void {
        if (this.selectedPulseIds.size === 0 && !this.overviewFilterActive && !this.similarityFilterActive) return;
        this.selectedPulseIds.clear();
        this.overviewPulseIds.clear();
        this.overviewFilterActive = false;
        this.similarityFilterActive = false;
        this.selectionSource = 'ui';
        this.syncMapVisibility();
        this.emit();
    }

    public setHoveredPulse(pulseId: string | undefined, source: InteractionSource = 'ui'): void {
        if (this.disposed) return;
        const resolved = pulseId && this.pulseIndex.get(pulseId) ? pulseId : undefined;
        this.lastHoverSource = source;
        this.hoverLink.publish(resolved, source);
    }

    public selectBeat(pulseId: string, resolution: PulseResolution, bin: number): void {
        if (this.disposed) return;
        if (this.pulseIndex.get(pulseId) && !this.selectedPulseIds.has(pulseId)) {
            this.selectedPulseIds.add(pulseId);
            this.selectionSource = 'beat';
            this.syncMapVisibility();
        }
        const maxBins = RESOLUTION_BIN_COUNT[resolution];
        const clamped = ((Math.trunc(bin) % maxBins) + maxBins) % maxBins;
        const changed = resolution !== this.resolution || clamped !== this.bin;
        this.resolution = resolution;
        this.bin = clamped;
        if (changed) {
            this.requestHeatmapsForCurrentBin();
        }
        this.emit();
    }

    public setSimilarityCityScope(scope: SimilarityCityScope): void {
        if (this.similarityCityScope === scope) return;
        this.similarityCityScope = scope;
        if (this.similarityFilterActive) {
            this.similarityFilterActive = false;
            this.selectedPulseIds = this.overviewFilterActive ? new Set(this.overviewPulseIds) : new Set();
            this.selectionSource = 'ui';
            this.syncMapVisibility();
        }
        this.emit();
    }

    public retryOverlay(datasetId: string): void {
        if (this.disposed) return;
        const view = this.views.find((v) => v.dataset.id === datasetId);
        if (!view || !view.overlay.available) return;
        const key: HeatmapBinKey = { resolution: this.resolution, bin: this.bin };
        view.overlay.requestedBin = key;
        view.overlay.errorMessage = undefined;
        view.requester.request(key);
        this.emit();
    }

    public setOverlayVisible(datasetId: string, visible: boolean): void {
        const view = this.views.find((v) => v.dataset.id === datasetId);
        if (!view) return;
        view.overlay.visible = visible;
        view.map.setHeatmapVisible(visible);
        this.emit();
    }

    public setBasemapVisible(datasetId: string, visible: boolean): boolean {
        const view = this.views.find((v) => v.dataset.id === datasetId);
        if (!view) return false;
        const ok = view.map.setBasemapVisible(visible);
        this.emit();
        return ok;
    }

    public onMapCameraEnd(handler: (datasetIndex: number, cam: import('../shared/camera-param').CameraPose) => void): () => void {
        this.cameraEndHandler = handler;
        return () => { if (this.cameraEndHandler === handler) this.cameraEndHandler = undefined; };
    }

    public setMapCamera(datasetIndex: number, cam: import('../shared/camera-param').CameraPose | null): void {
        this.views[datasetIndex]?.map.setCamera?.(cam);
    }

    public onMapRegionsChange(handler: (datasetIndex: number, rings: readonly Ring[]) => void): () => void {
        this.regionsChangeHandler = handler;
        return () => { if (this.regionsChangeHandler === handler) this.regionsChangeHandler = undefined; };
    }

    public setMapRegions(datasetIndex: number, rings: readonly Ring[]): void {
        const view = this.views[datasetIndex];
        if (!view) return;
        view.map.setRegions?.(rings);
        this.handleRegionsChanged(view.dataset.id, [...rings]);
    }

    public async destroy(): Promise<void> {
        if (this.disposed) return;
        this.disposed = true;
        this.cameraEndHandler = undefined;
        this.regionsChangeHandler = undefined;
        for (const view of this.views) {
            view.requester.dispose();
            view.map.destroy();
        }
        this.listeners.clear();
        for (const dispose of [...this.hoverDisposers]) dispose();
        await this.heatmapEngine?.destroy();
    }

    private computeCurrentSimilarity(): SimilaritySearchResult | undefined {
        const references = [...this.searchReferenceIds].flatMap(id => {
            const pulse = this.pulseIndex.get(id);
            return pulse ? [pulse] : [];
        });
        if (references.length === 0) return undefined;
        const candidates = this.views.flatMap(view => view.pulses)
            .filter(pulse => !this.overviewFilterActive || this.overviewPulseIds.has(pulse.id));
        return searchSimilarPulses(references, candidates, this.similarityCityScope);
    }

    private getAvailableResolutions(): PulseResolution[] {
        const set = new Set<PulseResolution>();
        for (const view of this.views) {
            for (const res of view.dataset.coverage.resolutions) {
                set.add(res);
            }
        }
        return Array.from(set);
    }

    private requestHeatmapsForCurrentBin(): void {
        const key: HeatmapBinKey = { resolution: this.resolution, bin: this.bin };
        for (const view of this.views) {
            view.overlay.requestedBin = key;
            if (!view.overlay.available) continue;
            view.requester.request(key);
        }
    }

    private handleMapSelection(datasetId: string, ids: AutkId[]): void {
        const view = this.views.find((v) => v.dataset.id === datasetId);
        if (!view) return;
        const nextIds = this.pulseIndex.pulseIds(ids).filter(key => this.pulseIndex.get(key)?.datasetId === datasetId);
        const previous = this.searchReferenceIds;
        this.searchReferenceIds = replaceDatasetSelection(previous, datasetId, nextIds);
        if (previous.size !== this.searchReferenceIds.size || [...previous].some(id => !this.searchReferenceIds.has(id))) {
            this.similarityFilterActive = false;
            this.selectedPulseIds = new Set(this.overviewFilterActive ? this.overviewPulseIds : []);
            this.selectionSource = 'map';
        }
        this.syncMapVisibility();
        this.emit();
    }

    private handleRegionsChanged(datasetId: string, rings: Ring[]): void {
        const view = this.views.find((v) => v.dataset.id === datasetId);
        if (!view) return;
        const matchedIds = rings.length === 0
            ? []
            : view.pulses
                .filter((pulse) => rings.some((ring) =>
                    pointInGeometry(pulse.lonLat, { type: 'Polygon', coordinates: [ring] }),
                ))
                .map((pulse) => pulse.id);
        const previous = this.searchReferenceIds;
        this.searchReferenceIds = replaceDatasetSelection(previous, datasetId, matchedIds);
        if (previous.size !== this.searchReferenceIds.size || [...previous].some(id => !this.searchReferenceIds.has(id))) {
            this.similarityFilterActive = false;
            this.selectedPulseIds = new Set(this.overviewFilterActive ? this.overviewPulseIds : []);
            this.selectionSource = 'map';
        }
        this.syncMapVisibility();
        this.emit();
    }

    private syncMapVisibility(): void {
        const visibleIds = this.selectedPulseIds.size > 0 || this.overviewFilterActive || this.similarityFilterActive
            ? this.selectedPulseIds : null;
        for (const view of this.views) {
            const ids = visibleIds === null ? null : view.pulses
                .filter(pulse => visibleIds.has(pulse.id))
                .map(pulse => pulse.autkId);
            view.map.setVisiblePulses(ids);
        }
    }

    private syncMapHover(): void {
        const hovered = this.hoverLink.value && this.pulseIndex.get(this.hoverLink.value);
        for (const view of this.views) {
            view.map.setHover(hovered && hovered.datasetId === view.dataset.id ? [hovered.autkId] : []);
        }
    }

    private emit(): void {
        const snapshot = this.getSnapshot();
        for (const listener of this.listeners) {
            listener(snapshot);
        }
    }
}
