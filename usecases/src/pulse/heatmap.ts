import type { FeatureCollection } from 'geojson';
import { AutkDb } from '@urban-toolkit/autk-db';
import { initializeUseCaseDb } from '../shared/duckdb';
import { RESOLUTION_BIN_COUNT } from './config';
import type { PulseResolution } from './config';
import { boundsToExtentFeatureCollection, parseEventsCsv } from './data';
import type { DatasetManifest, HeatmapManifestConfig, ParsedEventsCsv } from './data';

const EXTENT_TABLE = 'extent_bounds';
const RAW_EVENTS_TABLE = 'events_raw';
const FILTERED_EVENTS_TABLE = 'events_filtered';
const HEATMAP_TABLE = 'event_density';

const BIN_COLUMN_BY_RESOLUTION: Record<PulseResolution, string> = {
    hour: 'local_hour',
    dayOfWeek: 'local_dow',
    month: 'local_month',
};

export interface HeatmapBinKey {
    resolution: PulseResolution;
    bin: number;
}

export interface HeatmapBuildResult {
    datasetId: string;
    resolution: PulseResolution;
    bin: number;
    eventCount: number;
    raster: FeatureCollection<null>;
    durationMs: number;
}

export interface DatasetHeatmapState {
    datasetId: string;
    available: boolean;
    disabledReason?: string;
    totalEvents: number;
    countsByBin?: Record<PulseResolution, number[]>;
}

/**
 * Minimal subset of `AutkDb` required by `UrbanPulseHeatmapEngine`, allowing unit tests
 * to verify workspace serialization, fixed extents, and empty-bin handling cleanly.
 */
export interface HeatmapDbAdapter {
    init(): Promise<void>;
    setWorkspace(name: string): Promise<void>;
    loadGeojson(params: {
        geojsonObject: FeatureCollection;
        outputTableName: string;
        sourceCrs: string;
        layerType: 'polygons';
    }): Promise<unknown>;
    loadCsv(params: {
        csvObject: (string | number)[][];
        outputTableName: string;
        geometryColumns: { latColumnName: string; longColumnName: string };
        sourceCrs: string;
    }): Promise<unknown>;
    rawQuery(params: {
        query: string;
        output: { type: 'CREATE_TABLE'; tableName: string; source: 'user'; tableType: 'points' };
    }): Promise<unknown>;
    buildHeatmap(params: {
        tableJoinName: string;
        near: { distance: number };
        outputTableName: string;
        grid: { rows: number; columns: number };
        smoothingSigma: number;
        groupBy: Array<{ column: string; aggregateFn: 'count' }>;
    }): Promise<unknown>;
    getRaster(tableName: string): Promise<FeatureCollection<null>>;
    removeLayer(tableName: string): Promise<void>;
    destroy(): Promise<void>;
}

/**
 * Serializes workspace operations over a single `AutkDb` instance so async work in one
 * city view can never mutate another view's active workspace.
 */
export class UrbanPulseHeatmapEngine {
    private readonly db: HeatmapDbAdapter;
    private readonly heatmapConfig: HeatmapManifestConfig;
    private readonly datasetStates = new Map<string, DatasetHeatmapState>();
    private readonly hasHeatmapTable = new Set<string>();
    private initialized = false;
    private disposed = false;
    private queue: Promise<unknown> = Promise.resolve();

    public constructor(heatmapConfig: HeatmapManifestConfig, db?: HeatmapDbAdapter) {
        this.heatmapConfig = heatmapConfig;
        this.db = db ?? (new AutkDb() as unknown as HeatmapDbAdapter);
    }

    private workspaceName(datasetId: string): string {
        // DuckDB identifiers are case insensitive. Encode other IDs in a separate namespace.
        if (/^[a-z0-9_]+$/.test(datasetId)) return `up_${datasetId}`;
        return `upx_${Array.from(datasetId, c => c.codePointAt(0)!.toString(16)).join('_')}`;
    }

    private enqueue<T>(task: () => Promise<T>): Promise<T> {
        const next = this.queue.then(task, task);
        this.queue = next.then(
            () => undefined,
            () => undefined,
        );
        return next;
    }

    public async init(): Promise<void> {
        if (this.initialized) return;
        await initializeUseCaseDb(this.db);
        this.initialized = true;
    }

    public getDatasetState(datasetId: string): DatasetHeatmapState | undefined {
        return this.datasetStates.get(datasetId);
    }

    public async loadDatasetEvents(dataset: DatasetManifest, csvText: string): Promise<DatasetHeatmapState> {
        let parsed: ParsedEventsCsv;
        try {
            parsed = parseEventsCsv(csvText, dataset);
        } catch (error) {
            const state: DatasetHeatmapState = {
                datasetId: dataset.id,
                available: false,
                disabledReason: error instanceof Error ? error.message : String(error),
                totalEvents: 0,
            };
            this.datasetStates.set(dataset.id, state);
            return state;
        }

        return this.enqueue(async () => {
            if (this.disposed) {
                throw new Error('Heatmap engine has been disposed.');
            }
            await this.init();
            await this.db.setWorkspace(this.workspaceName(dataset.id));

            // Establish the fixed workspace bounding box before loading any event subset.
            await this.db.loadGeojson({
                geojsonObject: boundsToExtentFeatureCollection(dataset.bounds),
                outputTableName: EXTENT_TABLE,
                sourceCrs: 'EPSG:4326',
                layerType: 'polygons',
            });

            await this.db.loadCsv({
                csvObject: parsed.csvMatrix,
                outputTableName: RAW_EVENTS_TABLE,
                geometryColumns: {
                    latColumnName: 'latitude',
                    longColumnName: 'longitude',
                },
                sourceCrs: 'EPSG:4326',
            });

            const state: DatasetHeatmapState = {
                datasetId: dataset.id,
                available: true,
                totalEvents: parsed.eventCount,
                countsByBin: parsed.countsByBin,
            };
            this.datasetStates.set(dataset.id, state);
            return state;
        });
    }

    public markDatasetUnavailable(datasetId: string, reason: string): DatasetHeatmapState {
        const state: DatasetHeatmapState = {
            datasetId,
            available: false,
            disabledReason: reason,
            totalEvents: 0,
        };
        this.datasetStates.set(datasetId, state);
        return state;
    }

    /**
     * Recomputes the event-density raster for a single `(datasetId, resolution, bin)`.
     * Never caches earlier bins; always rebuilds from `events_raw` on the fixed extent.
     */
    public async buildBinHeatmap(
        datasetId: string,
        resolution: PulseResolution,
        bin: number,
    ): Promise<HeatmapBuildResult> {
        const maxBins = RESOLUTION_BIN_COUNT[resolution];
        if (!Number.isSafeInteger(maxBins)) throw new Error(`Invalid resolution "${resolution}".`);
        if (!Number.isSafeInteger(bin) || bin < 0 || bin >= maxBins) {
            throw new Error(`Invalid ${resolution} bin ${bin} (expected 0..${maxBins - 1}).`);
        }

        const state = this.datasetStates.get(datasetId);
        if (!state || !state.available) {
            throw new Error(state?.disabledReason ?? `Event overlay is unavailable for dataset "${datasetId}".`);
        }

        const binColumn = BIN_COLUMN_BY_RESOLUTION[resolution];
        const expectedCount = state.countsByBin?.[resolution][bin] ?? 0;

        return this.enqueue(async () => {
            if (this.disposed) {
                throw new Error('Heatmap engine has been disposed.');
            }
            const startedAt = performance.now();
            await this.db.setWorkspace(this.workspaceName(datasetId));

            await this.db.rawQuery({
                query: `SELECT * FROM ${RAW_EVENTS_TABLE} WHERE ${binColumn} = ${bin}`,
                output: {
                    type: 'CREATE_TABLE',
                    tableName: FILTERED_EVENTS_TABLE,
                    source: 'user',
                    tableType: 'points',
                },
            });

            if (this.hasHeatmapTable.has(datasetId)) {
                await this.db.removeLayer(HEATMAP_TABLE);
                this.hasHeatmapTable.delete(datasetId);
            }

            await this.db.buildHeatmap({
                tableJoinName: FILTERED_EVENTS_TABLE,
                near: { distance: this.heatmapConfig.nearDistanceMapUnits },
                outputTableName: HEATMAP_TABLE,
                grid: {
                    rows: this.heatmapConfig.rows,
                    columns: this.heatmapConfig.columns,
                },
                smoothingSigma: this.heatmapConfig.smoothingSigma,
                groupBy: [{ column: '*', aggregateFn: 'count' }],
            });
            this.hasHeatmapTable.add(datasetId);

            const raster = await this.db.getRaster(HEATMAP_TABLE);
            return {
                datasetId,
                resolution,
                bin,
                eventCount: expectedCount,
                raster,
                durationMs: Math.max(0, performance.now() - startedAt),
            };
        });
    }

    public async destroy(): Promise<void> {
        if (this.disposed) return;
        this.disposed = true;
        try {
            await this.queue;
        } finally {
            if (this.initialized) {
                await this.db.destroy();
            }
        }
    }
}

export interface LatestRequestCallbacks<T> {
    onApplied: (result: T) => void;
    onError: (error: Error, requested: HeatmapBinKey) => void;
    onBusyChange?: (busy: boolean) => void;
}

/**
 * Coalesces rapid bin changes for one view so at most one request is in flight and
 * only the newest requested bin is ever applied. Older results are discarded.
 */
export class LatestBinRequester<T> {
    private running?: Promise<void>;
    private pending: HeatmapBinKey | undefined;
    private disposed = false;

    public constructor(
        private readonly execute: (key: HeatmapBinKey) => Promise<T>,
        private readonly callbacks: LatestRequestCallbacks<T>,
    ) {}

    /** Startup waits for the same queue that handles subsequent bin changes. */
    public request(key: HeatmapBinKey): Promise<void> {
        if (this.disposed) return Promise.resolve();
        this.pending = { ...key };
        if (this.running) return this.running;

        // Publish the promise before busy listeners can request another bin.
        let begin!: () => void;
        const running = new Promise<void>(resolve => {
            begin = () => resolve(this.drain());
        });
        this.running = running;
        begin();
        return running;
    }

    public dispose(): void {
        this.disposed = true;
        this.pending = undefined;
    }

    private async drain(): Promise<void> {
        try {
            this.callbacks.onBusyChange?.(true);
            while (!this.disposed && this.pending) {
                const key = this.pending;
                this.pending = undefined;

                // Only this loop consumes pending, so any queued key supersedes this read.
                try {
                    const result = await this.execute(key);
                    if (!this.disposed && !this.pending) this.callbacks.onApplied(result);
                } catch (error) {
                    if (!this.disposed && !this.pending) {
                        const normalized = error instanceof Error ? error : new Error(String(error));
                        this.callbacks.onError(normalized, key);
                    }
                }
            }
        } finally {
            this.running = undefined;
            if (!this.disposed) this.callbacks.onBusyChange?.(false);
        }
    }
}
