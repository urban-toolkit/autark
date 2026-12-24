import { AsyncDuckDB, AsyncDuckDBConnection } from '@duckdb/duckdb-wasm';
import { FeatureCollection } from 'geojson';

import { derivedQuery, type DeriveLayerParams } from './use-cases/raw-query/derive-layer';
import { loadDb } from './duckdb';
import { qualifySqlTable, quoteSqlIdentifier, sqlCrs, sqlEnvelope, sqlNumber } from './utils';

import {
    CsvTable,
    type LayerCollection,
    GeotiffTable,
    GeojsonTable,
    isRasterTable,
    isRenderableTable,
    isVectorTable,
    JsonTable,
    OsmLayerTable,
    Table,
} from './interfaces';
import type { AutkDbInitOptions, WorkspaceConfiguration, WorkspaceData } from './interfaces';
import type { BoundingBox, LayerType, PropertyEdit } from '@urban-toolkit/autk-core';

import {
    DEFAULT_WORKSPACE_NAME,
    DEFAULT_SOURCE_CRS,
    DEFAULT_WORKSPACE_CRS,
    DEFAULT_WORKSPACE_PRECISION_GRID,
    AUTK_ID_COLUMN,
    AUTK_SOURCE_IDS_COLUMN,
    OSM_ELEMENT_METADATA_COLUMN,
} from './consts';

import { DropTableUseCase } from './use-cases/drop-table';
import { GetLayerBboxUseCase } from './use-cases/get-layer-bbox';
import { GetOsmBboxUseCase } from './internal/get-osm-bbox/use-case';
import { BuildHeatmapUseCase } from './use-cases/build-heatmap';
import type { BuildHeatmapParams } from './use-cases/build-heatmap/interfaces';
import { GetLayerUseCase } from './use-cases/get-layer';
import { layerFilterSql } from './use-cases/get-layer/filter';
import type { GetLayerOptions } from './use-cases/get-layer/interfaces';
import { GetRasterUseCase } from './use-cases/get-raster';
import { GetTableUseCase } from './use-cases/get-table';
import type { GetTableOutput } from './use-cases/get-table/interfaces';
import { LoadCsvUseCase } from './use-cases/load-csv';
import type { LoadCsvParams } from './use-cases/load-csv/interfaces';
import { LoadGeojsonUseCase } from './use-cases/load-geojson';
import type { LoadGeojsonParams } from './use-cases/load-geojson/interfaces';
import { LoadGeoTiffUseCase } from './use-cases/load-geotiff';
import type { LoadGeoTiffParams } from './use-cases/load-geotiff/interfaces';
import { RasterStore } from './raster-store';
import { LoadJsonUseCase } from './use-cases/load-json';
import type { LoadJsonParams } from './use-cases/load-json/interfaces';
import { LoadOsmLayerUseCase } from './use-cases/load-osm-layer';
import type { LoadOsmLayerParams } from './use-cases/load-osm-layer/interfaces';
import { LoadOsmFromOverpassApiUseCase } from './use-cases/load-osm-overpass';
import type { LoadOsmParams, OsmLoadTimings } from './use-cases/load-osm-overpass/interfaces';
import { checkTagSets } from './use-cases/load-osm-overpass/interfaces';
import { LoadOsmFromPbfUseCase } from './use-cases/load-osm-pbf';
import { OsmProcessingPipeline } from './internal/process-osm/pipeline';
import { PolygonizeOsmSurfaceUseCase } from './internal/process-osm-surface/use-case';
import { RawQueryUseCase } from './use-cases/raw-query';
import type { RawQueryParams, RawQueryOutput } from './use-cases/raw-query/interfaces';
import { SpatialJoinUseCase } from './use-cases/spatial-join';
import type { SpatialQueryParams } from './use-cases/spatial-join/interfaces';
import { patchProperties } from './use-cases/patch-properties/use-case';
import { UpdateTableUseCase } from './use-cases/update-table';
import type { UpdateTableParams } from './use-cases/update-table/interfaces';

/**
 * DuckDB-backed spatial database for loading, querying, and managing urban datasets.
 *
 * Supports multiple isolated workspaces, each with its own schema, registered tables, and cached spatial metadata.
 *
 * @throws Never throws. Initialization happens later via `init()`.
 * @example
 * const db = new AutkDb();
 * await db.init();
 * await db.loadOsm({
 *   queryArea: { geocodeArea: 'New York', areas: ['Manhattan Island'] },
 *   autoLoadLayers: { layers: ['buildings', 'roads', 'parks', 'water'] },
 * });
 */
export class AutkDb {
    /** DuckDB database instance created during initialization. */
    private db?: AsyncDuckDB;

    /** Active DuckDB connection used by all queries and loaders. */
    private conn?: AsyncDuckDBConnection;

    /** Name of the workspace schema currently selected for operations. */
    private currentWorkspace: string = DEFAULT_WORKSPACE_NAME;

    /** In-memory registry of workspace metadata keyed by schema name. */
    private workspaces: Map<string, WorkspaceData> = new Map();

    /** Instance-scoped store for compact raster band arrays. */
    private readonly rasterStore = new RasterStore();

    /** In-flight initialization promise used to deduplicate concurrent `init()` calls. */
    private initPromise?: Promise<void>;

    /** Aborts the in-flight initialization at once and terminates its engine/worker; set while `initialize()` runs. */
    private abortInit?: () => void;

    /** Monotonic counter incremented by `destroy()` to cancel in-flight initialization. */
    private lifecycleEpoch = 0;

    /** Shared OSM processing pipeline used by OSM loading use cases. */
    private osmProcessingPipeline?: OsmProcessingPipeline;

    /** Overpass-based OSM loader initialized after the database connection is ready. */
    private loadOsmFromOverpassApiUseCase?: LoadOsmFromOverpassApiUseCase;

    /** PBF-based OSM loader initialized after the database connection is ready. */
    private loadOsmFromPbfUseCase?: LoadOsmFromPbfUseCase;

    /** CSV loading use case bound to the active database connection. */
    private loadCsvUseCase?: LoadCsvUseCase;

    /** OSM layer extraction use case bound to the active database connection. */
    private loadOsmLayerUseCase?: LoadOsmLayerUseCase;

    /** GeoJSON layer loading use case bound to the active database connection. */
    private loadGeojsonUseCase?: LoadGeojsonUseCase;

    /** JSON loading use case bound to the active database connection. */
    private loadJsonUseCase?: LoadJsonUseCase;

    /** GeoJSON export use case for renderable layer tables. */
    private getLayerUseCase?: GetLayerUseCase;

    /** Spatial join use case used by higher-level query operations. */
    private spatialJoinUseCase?: SpatialJoinUseCase;

    /** Geometry extent query use case for renderable layers. */
    private getLayerBboxUseCase?: GetLayerBboxUseCase;

    /** Table drop use case used for cleanup and overwrite flows. */
    private dropTableUseCase?: DropTableUseCase;

    /** GeoTIFF raster loading use case bound to the active database connection. */
    private loadGeoTiffUseCase?: LoadGeoTiffUseCase;

    /** Arbitrary SQL execution use case bound to the active database connection. */
    private rawQueryUseCase?: RawQueryUseCase;

    /** OSM extent extraction use case for newly loaded OSM datasets. */
    private getOsmBboxUseCase?: GetOsmBboxUseCase;

    /** Surface polygonization use case for converting surface lines into polygons. */
    private polygonizeOsmSurfaceUseCase?: PolygonizeOsmSurfaceUseCase;

    /** Heatmap construction use case that aggregates source values into grid cells. */
    private buildHeatmapUseCase?: BuildHeatmapUseCase;

    /** Table data reader use case for plain-object row output. */
    private getTableUseCase?: GetTableUseCase;

    /** Raster export use case for packed FeatureCollection output. */
    private getRasterUseCase?: GetRasterUseCase;

    /** Table update use case for replace and keyed update strategies. */
    private updateTableUseCase?: UpdateTableUseCase;

    /**
     * Returns metadata for all tables in the current workspace.
     *
     * Exposes the live table registry for the active workspace without querying DuckDB again.
     *
     * @returns Array of table metadata objects for the current workspace.
     * @throws If the active workspace is missing from the internal registry.
     * @example
     * const tables = db.getTablesMetadata();
     * console.log(tables.map((table) => table.name));
     */
    getTablesMetadata(): Array<Table> {
        return this.getCurrentWorkspaceData().tables;
    }

    /**
     * Initializes DuckDB and the spatial extension for use by the database wrapper.
     *
     * Must be called before any other database operation so workspaces, use cases, and the shared connection are ready.
     * Repeated calls on an already-initialized instance are no-ops; concurrent calls share the same initialization promise.
     *
     * @returns Resolves when DuckDB, the spatial extension, and the default workspace have been initialized.
     * @throws If DuckDB WebAssembly fails to load, the connection cannot be opened, the spatial extension cannot be installed, or `destroy()` is called during initialization.
     * @example
     * const db = new AutkDb();
     * await db.init();
     */
    async init(options?: AutkDbInitOptions): Promise<void> {
        if (this.db && this.conn) return;
        if (this.initPromise) return this.initPromise;

        const pending = this.initialize(options).finally(() => {
            if (this.initPromise === pending) {
                this.initPromise = undefined;
            }
        });
        this.initPromise = pending;
        return pending;
    }

    /**
     * Closes the active DuckDB connection, terminates the underlying engine/worker, and releases in-memory metadata and raster payloads.
     *
     * An `init()` still in flight is ended at once: its engine/worker is terminated and that `init()` rejects.
     * The worker is terminated without waiting for it to answer, so a worker that never answers is still ended.
     *
     * Safe to call multiple times or before `init()`. After `destroy()`, `init()` may be called again to start a fresh instance.
     *
     * @returns Resolves when owned resources have been released.
     */
    async destroy(): Promise<void> {
        this.lifecycleEpoch += 1;
        const pendingInit = this.initPromise;
        const abortInit = this.abortInit;
        const db = this.db;
        const conn = this.conn;
        this.initPromise = undefined;
        this.abortInit = undefined;
        this.resetRuntimeState();

        abortInit?.();
        if (pendingInit) {
            await pendingInit.catch(() => undefined);
        }
        await this.closeResources(db, conn);
    }

    private async initialize(options?: AutkDbInitOptions): Promise<void> {
        const epoch = this.lifecycleEpoch;
        let db: AsyncDuckDB | undefined;
        let conn: AsyncDuckDBConnection | undefined;
        // The engine loadDb made, known before it is instantiated so an abort can terminate it.
        let made: AsyncDuckDB | undefined;

        // destroy() aborts this start at once: a worker that never answers would hold the step under way forever.
        const aborted = new Promise<never>((_, reject) => {
            this.abortInit = () => {
                void this.closeResources(made);
                reject(new Error('Database was destroyed during initialization.'));
            };
        });
        aborted.catch(() => undefined);
        // Once aborted, no step starts, so the terminated worker is asked nothing.
        const step = <T>(request: () => Promise<T>): Promise<T> =>
            epoch === this.lifecycleEpoch ? Promise.race([request(), aborted]) : aborted;
        // loadDb hands over its engine before instantiating it, and again once it is ready.
        // An engine it makes after an abort is terminated at once.
        const own = (engine: AsyncDuckDB): AsyncDuckDB => {
            if (epoch !== this.lifecycleEpoch) {
                if (engine !== made) void this.closeResources(engine);
                throw new Error('Database was destroyed during initialization.');
            }
            made = engine;
            return engine;
        };

        try {
            db = await step<AsyncDuckDB>(() => loadDb(options, own).then(own));
            if (epoch !== this.lifecycleEpoch) {
                throw new Error('Database was destroyed during initialization.');
            }

            conn = await step(() => db!.connect());
            if (epoch !== this.lifecycleEpoch) {
                throw new Error('Database was destroyed during initialization.');
            }

            await step(() => conn!.query('INSTALL spatial; LOAD spatial;'));
            await step(() => conn!.query(`CREATE SCHEMA IF NOT EXISTS ${DEFAULT_WORKSPACE_NAME}`));
            await step(() => conn!.query(`USE ${DEFAULT_WORKSPACE_NAME}`));
            if (epoch !== this.lifecycleEpoch) {
                throw new Error('Database was destroyed during initialization.');
            }

            this.abortInit = undefined;
            this.db = db;
            this.conn = conn;
            this.currentWorkspace = DEFAULT_WORKSPACE_NAME;
            this.workspaces.clear();
            this.rasterStore.clear();
            this.workspaces.set(DEFAULT_WORKSPACE_NAME, {
                tables: [],
                crs: DEFAULT_WORKSPACE_CRS,
                precisionGrid: DEFAULT_WORKSPACE_PRECISION_GRID,
                workspaceBoundingBox: undefined,
                workspaceCropLayer: null,
            });

            this.osmProcessingPipeline = new OsmProcessingPipeline(this.db, this.conn);
            this.loadOsmFromOverpassApiUseCase = new LoadOsmFromOverpassApiUseCase(this.conn, this.osmProcessingPipeline);
            this.loadOsmFromPbfUseCase = new LoadOsmFromPbfUseCase(this.conn, this.osmProcessingPipeline);

            this.loadCsvUseCase = new LoadCsvUseCase(this.db, this.conn);
            this.loadJsonUseCase = new LoadJsonUseCase(this.db, this.conn);
            this.loadOsmLayerUseCase = new LoadOsmLayerUseCase(this.db, this.conn);
            this.loadGeojsonUseCase = new LoadGeojsonUseCase(this.db, this.conn);
            this.loadGeoTiffUseCase = new LoadGeoTiffUseCase(this.db, this.conn, this.rasterStore);

            this.polygonizeOsmSurfaceUseCase = new PolygonizeOsmSurfaceUseCase(this.db, this.conn);

            this.spatialJoinUseCase = new SpatialJoinUseCase(this.conn, this.rasterStore);
            this.buildHeatmapUseCase = new BuildHeatmapUseCase(this.conn, this.rasterStore);

            this.getLayerBboxUseCase = new GetLayerBboxUseCase(this.conn);
            this.getLayerUseCase = new GetLayerUseCase(this.conn);
            this.getRasterUseCase = new GetRasterUseCase(this.conn, this.rasterStore);
            this.getOsmBboxUseCase = new GetOsmBboxUseCase(this.conn);
            this.getTableUseCase = new GetTableUseCase(this.conn);

            this.updateTableUseCase = new UpdateTableUseCase(this.db, this.conn);
            this.dropTableUseCase = new DropTableUseCase(this.conn);

            this.rawQueryUseCase = new RawQueryUseCase(this.conn);
        } catch (error) {
            // An aborted start's worker is already terminated, so its cleanup asks that worker nothing.
            if (epoch !== this.lifecycleEpoch) throw error;
            this.abortInit = undefined;
            await this.closeResources(db, conn);
            if (epoch === this.lifecycleEpoch) {
                this.resetRuntimeState();
            }
            throw error;
        }
    }

    private resetRuntimeState(): void {
        this.db = undefined;
        this.conn = undefined;
        this.currentWorkspace = DEFAULT_WORKSPACE_NAME;
        this.workspaces.clear();
        this.rasterStore.clear();

        this.osmProcessingPipeline = undefined;
        this.loadOsmFromOverpassApiUseCase = undefined;
        this.loadOsmFromPbfUseCase = undefined;
        this.loadCsvUseCase = undefined;
        this.loadJsonUseCase = undefined;
        this.loadOsmLayerUseCase = undefined;
        this.loadGeojsonUseCase = undefined;
        this.loadGeoTiffUseCase = undefined;
        this.polygonizeOsmSurfaceUseCase = undefined;
        this.spatialJoinUseCase = undefined;
        this.buildHeatmapUseCase = undefined;
        this.getLayerBboxUseCase = undefined;
        this.getLayerUseCase = undefined;
        this.getRasterUseCase = undefined;
        this.getOsmBboxUseCase = undefined;
        this.getTableUseCase = undefined;
        this.updateTableUseCase = undefined;
        this.dropTableUseCase = undefined;
        this.rawQueryUseCase = undefined;
    }

    private async closeResources(db?: AsyncDuckDB, conn?: AsyncDuckDBConnection): Promise<void> {
        // The close is sent but not awaited: a worker that never answers it must still be terminated.
        void conn?.close().catch(() => undefined);
        try {
            await db?.terminate();
        } catch {
            // Ignore engine termination errors during cleanup.
        }
    }

    /**
     * Switches to a workspace, creating its schema and cache entry if needed.
     *
     * Updates both the active DuckDB schema and the in-memory workspace registry used by this instance.
     *
     * @param name - Workspace identifier: starts with a letter or underscore; remaining characters are letters, digits, or underscores.
     * @param configuration - Optional CRS and precision grid. Both values are required together.
     * @returns Resolves when the workspace has been created if necessary and set as active.
     * @throws If the database has not been initialized, configuration is invalid, or existing tables would change CRS.
     * @example
     * await db.setWorkspace('my_analysis', { crs: 'EPSG:3395', precisionGrid: 0.01 });
     * await db.loadCsv({ csvFileUrl: '/data.csv', outputTableName: 'points' });
     */
    async setWorkspace(name: string, configuration?: WorkspaceConfiguration): Promise<void> {
        if (!this.conn) {
            throw new Error('Database not initialized. Please call init() first.');
        }
        if (configuration) this.validateWorkspaceConfiguration(configuration);
        const identifier = quoteSqlIdentifier(name);
        const existing = this.workspaces.get(name);
        const changed = existing && configuration && (configuration.crs !== existing.crs || configuration.precisionGrid !== existing.precisionGrid);
        if (changed && existing.tables.length > 0) {
            throw new Error(`Cannot change the CRS or precision grid of non-empty workspace '${name}'. Create a new workspace or reload its layers.`);
        }
        if (!existing) await this.conn.query(`CREATE SCHEMA IF NOT EXISTS ${identifier}`);
        await this.conn.query(`USE ${identifier}`);

        if (!existing) {
            this.workspaces.set(name, {
                tables: [],
                ...(configuration ?? { crs: DEFAULT_WORKSPACE_CRS, precisionGrid: DEFAULT_WORKSPACE_PRECISION_GRID }),
                workspaceBoundingBox: undefined,
                workspaceCropLayer: null,
            });
        } else if (changed) {
            existing.crs = configuration.crs;
            existing.precisionGrid = configuration.precisionGrid;
            existing.workspaceBoundingBox = undefined;
            existing.workspaceCropLayer = null;
        }
        this.currentWorkspace = name;
    }

    /**
     * Returns the names of all workspaces known to this instance.
     *
     * Uses the in-memory workspace registry rather than discovering schemas from DuckDB.
     *
     * @returns Array of registered workspace names.
     * @throws Never throws.
     * @example
     * const names = db.getWorkspaces();
     * console.log(names); // ['autk', 'analysis-a']
     */
    getWorkspaces(): string[] {
        return Array.from(this.workspaces.keys());
    }

    /**
     * Returns the name of the workspace currently selected for operations.
     *
     * This value changes when `setWorkspace()` succeeds.
     *
     * @returns Current workspace name.
     * @throws Never throws.
     * @example
     * console.log(db.getCurrentWorkspace()); // 'autk'
     */
    getCurrentWorkspace(): string {
        return this.currentWorkspace;
    }

    /**
     * Returns the CRS and precision grid used for stored vectors and spatial results in the active workspace.
     *
     * @returns A copy of the active workspace configuration.
     */
    getWorkspaceConfiguration(): WorkspaceConfiguration {
        const { crs, precisionGrid } = this.getCurrentWorkspaceData();
        return { crs, precisionGrid };
    }

    /**
     * Loads OpenStreetMap data from the Overpass API or a PBF file and extracts thematic layers.
     *
     * `autoLoadLayers` is required. The raw OSM import tables are treated as temporary
     * staging tables and are always dropped after the requested layers are extracted.
     * Surface is always built, excluding sea when coastline reconstruction succeeds.
     * Named coastlines use the geocode bbox, not only the selected areas. Requested
     * water also includes bbox(areas) minus classified land, marked generated=coastline.
     * Missing/invalid coastal data never generates presumed sea. Surface stays hidden
     * unless requested; other layers/tag sets use it as a crop. Building parts remain
     * uncut; parts not fully covered by the surface are discarded and survivors reindexed.
     *
     * @param params - Area query, optional output table name, and required layer extraction settings.
     * @returns Timing breakdown for OSM download and layer extraction.
     * @throws If the database is not initialized.
     * @example
     * const timings = await db.loadOsm({
     *   queryArea: { geocodeArea: 'New York', areas: ['Manhattan Island'] },
     *   autoLoadLayers: {
     *     layers: ['buildings', 'roads', 'surface'],
     *   },
     * });
     */
    async loadOsm(params: LoadOsmParams): Promise<OsmLoadTimings> {
        if (
            !this.db ||
            !this.conn ||
            !this.loadOsmFromOverpassApiUseCase ||
            !this.loadOsmFromPbfUseCase ||
            !this.dropTableUseCase ||
            !this.getOsmBboxUseCase ||
            !this.polygonizeOsmSurfaceUseCase ||
            !this.loadOsmLayerUseCase
        )
            throw new Error('Database not initialized. Please call init() first.');

        if (!Array.isArray(params.autoLoadLayers?.layers) || params.autoLoadLayers.layers.some(layer => !['surface', 'parks', 'water', 'buildings', 'roads'].includes(layer))) {
            throw new Error('OSM layers must be surface, parks, water, buildings, or roads.');
        }
        const tagSets = checkTagSets(params.tagSets);

        const workspaceData = this.getCurrentWorkspaceData();
        if (workspaceData.tables.some((table) => table.source !== 'osm')) {
            const message = 'OpenStreetMap data must be loaded before non-OSM layers so it can establish the workspace context.';
            console.error(message);
            throw new Error(message);
        }

        const targetCrs = workspaceData.crs;
        const sourceCrs = params.sourceCrs ?? DEFAULT_SOURCE_CRS;
        const outputTableName = params.outputTableName ?? 'table_osm';

        const loadParams = { ...params, tagSets, outputTableName, workspace: this.currentWorkspace };
        const execResult = params.pbfFileUrl
            ? await this.loadOsmFromPbfUseCase.exec(loadParams)
            : await this.loadOsmFromOverpassApiUseCase.exec(loadParams);
        try {
            for (const table of execResult.tables) {
                this.registerTable(table);
            }

            const timings: OsmLoadTimings = {
                osmElementCount: execResult.osmElementCount,
                boundaryElementCount: execResult.boundaryElementCount,
                osmDataProcessingMs: execResult.osmDataProcessingMs,
                boundariesProcessingMs: execResult.boundariesProcessingMs,
                layers: [],
            };

            const boundaryTableName = `${outputTableName}_boundaries`;
            const osmBoundingBox = await this.getOsmBboxUseCase.exec({
                osmTableName: boundaryTableName,
                workspace: this.currentWorkspace,
                targetCrs,
            });
            if (!workspaceData.workspaceBoundingBox) {
                workspaceData.workspaceBoundingBox = osmBoundingBox;
            }

            let surfaceLayerName: string | null = null;
            let classifiedLandJson: string | null = null;
            const clippableLayerNames: string[] = [];

            const requestedLayers = params.autoLoadLayers.layers;
            const layers = [...new Set([...requestedLayers, 'surface' as const])];
            for (const layer of layers) {
                const shouldCropToBbox = layer !== 'buildings';

                const layerParams: LoadOsmLayerParams = {
                    osmInputTableName: outputTableName,
                    sourceCrs,
                    layer,
                };

                layerParams.boundingBox = shouldCropToBbox ? osmBoundingBox : undefined;

                const t0 = performance.now();
                const layerTable = await this.loadOsmLayer({ ...layerParams, workspaceCrs: targetCrs });
                const loadMs = performance.now() - t0;

                const countResult = await this.conn.query(
                    `SELECT COUNT(*) as cnt FROM ${qualifySqlTable(this.currentWorkspace, layerTable.name)}`
                );
                const featureCount = Number(countResult.toArray()[0].cnt);

                if (requestedLayers.includes(layer)) {
                    timings.layers.push({ layerName: layerTable.name, layerType: layer, loadMs, featureCount });
                }

                if (layer === 'surface') {
                    const updatedTable = await this.polygonizeOsmSurfaceUseCase.exec(
                        { surfaceTableName: layerTable.name, workspace: this.currentWorkspace },
                        layerTable
                    );
                    const tableIndex = workspaceData.tables.findIndex((t) => t.name === layerTable.name);
                    if (tableIndex !== -1) workspaceData.tables[tableIndex] = updatedTable;
                    await this.normalizeGeometryPrecision(updatedTable);
                    if (execResult.surfaceMask) {
                        const maskJson = JSON.stringify(execResult.surfaceMask).replace(/'/g, "''");
                        const mask = `ST_ReducePrecision(ST_Transform(ST_GeomFromGeoJSON('${maskJson}'), 'EPSG:4326', ${sqlCrs(targetCrs)}, always_xy := true), ${sqlNumber(workspaceData.precisionGrid)})`;
                        const validation = (await this.conn.query(`SELECT ST_IsValid(${mask}) AS valid_geometry,
                            NOT ST_IsEmpty(ST_GeomFromGeoJSON('${maskJson}')) AND ST_IsEmpty(${mask}) AS collapsed`)).toArray()[0];
                        if (validation.collapsed) {
                            throw new Error(`Workspace precisionGrid ${workspaceData.precisionGrid} collapses the coastline mask; use a finer grid in a new workspace.`);
                        }
                        if (validation.valid_geometry) {
                            classifiedLandJson = maskJson;
                            await this.conn.query('BEGIN TRANSACTION');
                            try {
                                await this.conn.query(`UPDATE ${qualifySqlTable(this.currentWorkspace, layerTable.name)}
                                    SET geometry = ST_ReducePrecision(ST_CollectionExtract(ST_Intersection(ST_MakeValid(geometry), ${mask}), 3), ${sqlNumber(workspaceData.precisionGrid)});
                                    DELETE FROM ${qualifySqlTable(this.currentWorkspace, layerTable.name)} WHERE ST_IsEmpty(geometry);`);
                                await this.conn.query('COMMIT');
                            } catch (error) {
                                await this.conn.query('ROLLBACK');
                                throw error;
                            }
                        } else {
                            console.warn('[autk-db] Invalid reconstructed coastline mask; surface uses the full query area instead and coastal water is not generated.');
                        }
                    }
                    const internalLayers = workspaceData.internalLayerNames ??= [];
                    workspaceData.internalLayerNames = internalLayers.filter(name => name !== layerTable.name);
                    if (!requestedLayers.includes('surface')) workspaceData.internalLayerNames.push(layerTable.name);
                    await this.refreshStoredBoundingBox(layerTable.name);
                    workspaceData.workspaceCropLayer = layerTable.name;
                    surfaceLayerName = layerTable.name;
                } else {
                    clippableLayerNames.push(layerTable.name);
                }
            }

            if (surfaceLayerName && clippableLayerNames.length > 0) {
                for (const layerName of clippableLayerNames) {
                    const cropGeometry = !layerName.endsWith('_buildings');
                    await this.clipLayerToLayer(layerName, surfaceLayerName, this.currentWorkspace, cropGeometry);
                    await this.refreshStoredBoundingBox(layerName);
                }
            }

            // Coastal context belongs to the requested water layer, but not to
            // the administrative/terrestrial workspace crop used for analysis.
            // Subtract only inside the successfully classified geocode extent.
            if (requestedLayers.includes('water') && classifiedLandJson && execResult.coastlineExtent) {
                const t0 = performance.now();
                const area = execResult.queryExtent;
                const region = execResult.coastlineExtent;
                const window = `ST_Intersection(${sqlEnvelope({ minLon: area.west, minLat: area.south, maxLon: area.east, maxLat: area.north })},
                    ${sqlEnvelope({ minLon: region.west, minLat: region.south, maxLon: region.east, maxLat: region.north })})`;
                const sea = `ST_ReducePrecision(ST_Transform(ST_CollectionExtract(
                    ST_Difference(${window}, ST_GeomFromGeoJSON('${classifiedLandJson}')), 3),
                    'EPSG:4326', ${sqlCrs(targetCrs)}, always_xy := true), ${sqlNumber(workspaceData.precisionGrid)})`;
                const waterName = `${outputTableName}_water`;
                const waterTable = qualifySqlTable(this.currentWorkspace, waterName);
                await this.conn.query('BEGIN TRANSACTION');
                try {
                    await this.conn.query(`INSERT INTO ${waterTable} (id, properties, refs, geometry, ${OSM_ELEMENT_METADATA_COLUMN})
                        SELECT (SELECT COALESCE(LEAST(MIN(id), 0), 0) - 1 FROM ${waterTable}),
                            map(['natural', 'water', 'generated'], ['water', 'sea', 'coastline']), []::BIGINT[], geometry, '[]'::JSON
                        FROM (SELECT ${sea} AS geometry) WHERE NOT ST_IsEmpty(geometry);`);
                    await this.conn.query('COMMIT');
                } catch (error) {
                    await this.conn.query('ROLLBACK');
                    throw error;
                }
                await this.refreshStoredBoundingBox(waterName);
                const timing = timings.layers.find(item => item.layerName === waterName)!;
                timing.loadMs += performance.now() - t0;
                timing.featureCount = Number((await this.conn.query(`SELECT COUNT(*) AS cnt FROM ${waterTable}`)).toArray()[0].cnt);
            }

            for (const tagSet of tagSets) {
                const previousTables = [...workspaceData.tables];
                const t0 = performance.now();
                await this.conn.query('BEGIN TRANSACTION');
                try {
                    const table = await this.loadOsmLayerUseCase.execTagSet({
                        osmInputTableName: outputTableName, tagSet, sourceCrs,
                        workspaceCrs: targetCrs, workspace: this.currentWorkspace,
                    });
                    this.registerTable(table);
                    await this.normalizeGeometryPrecision(table);
                    await this.clipLayerToLayer(table.name, surfaceLayerName!, this.currentWorkspace, tagSet.type !== 'points', false);
                    const qualifiedTable = qualifySqlTable(this.currentWorkspace, table.name);
                    // Intersections can be mixed-dimensional (e.g. a polygon merely touches the boundary).
                    const dimension = tagSet.type === 'points' ? 1 : tagSet.type === 'polylines' ? 2 : 3;
                    await this.conn.query(`UPDATE ${qualifiedTable} SET geometry = ST_CollectionExtract(geometry, ${dimension});
                        DELETE FROM ${qualifiedTable} WHERE geometry IS NULL OR ST_IsEmpty(geometry);`);
                    const featureCount = Number((await this.conn.query(`SELECT COUNT(*) AS cnt FROM ${qualifiedTable}`)).toArray()[0].cnt);
                    // A reload retains only this set's requested, nonempty family.
                    for (const type of ['points', 'polylines', 'polygons']) {
                        const name = `${outputTableName}_${tagSet.name}_${type}`;
                        if (name === table.name && featureCount > 0) continue;
                        await this.conn.query(`DROP TABLE IF EXISTS ${qualifySqlTable(this.currentWorkspace, name)}`);
                        workspaceData.tables = workspaceData.tables.filter(item => item.name !== name);
                    }
                    if (featureCount > 0) await this.initializeSpatialMetadata(table);
                    await this.conn.query('COMMIT');
                    if (featureCount > 0) timings.layers.push({
                        layerName: table.name, layerType: table.type, tagSet: tagSet.name,
                        loadMs: performance.now() - t0, featureCount,
                    });
                } catch (error) {
                    await this.conn.query('ROLLBACK');
                    workspaceData.tables = previousTables;
                    throw error;
                }
            }

            console.log(`OSM data loaded and completed in workspace '${this.currentWorkspace}'!`);

            return timings;
        } finally {
            for (const table of execResult.tables) {
                const result = await this.dropTableUseCase.exec({ tableName: table.name, workspace: loadParams.workspace });
                if (result.success) {
                    workspaceData.tables = workspaceData.tables.filter((t) => t.name !== table.name);
                } else {
                    console.warn(`[AutkDb.loadOsm] Could not clean staging table ${loadParams.workspace}.${table.name}: ${result.message}`);
                }
            }
        }
    }

    /**
     * Loads a CSV file into the database, optionally creating geometry from coordinate or WKT columns.
     *
     * Supports the default `Latitude` / `Longitude` shorthand, custom lat/lng column names, or a single WKT geometry column.
     * When `geometryColumns` is set, the table participates in the active workspace's spatial extent: if another geometry
     * layer was loaded first, rows outside that extent are filtered or clipped (use `setWorkspace()` for an independent extent).
     *
     * @param params - File URL or array, table name, and optional geometry column mapping.
     * @returns The created CSV table metadata.
     * @throws If the database is not initialized, both `csvFileUrl` and `csvObject` are provided, geometry creation fails, or WKT geometry families are mixed.
     * @example
     * const table = await db.loadCsv({
     *   csvFileUrl: '/data/stations.csv',
     *   outputTableName: 'stations',
     *   geometryColumns: true,
     * });
     */
    async loadCsv(params: LoadCsvParams): Promise<CsvTable> {
        if (!this.db || !this.conn || !this.loadCsvUseCase)
            throw new Error('Database not initialized. Please call init() first.');

        return this.loadVectorTable(() => this.loadCsvUseCase!.exec({
            ...params,
            workspace: this.currentWorkspace,
            workspaceCrs: this.getCurrentWorkspaceData().crs,
        }));
    }

    /**
     * Loads a JSON array into the database, optionally creating geometry from coordinate or WKT fields.
     *
     * Supports the default `Latitude` / `Longitude` shorthand, custom lat/lng field names, or a single WKT geometry field.
     * When `geometryColumns` is set, the table participates in the active workspace's spatial extent: if another geometry
     * layer was loaded first, rows outside that extent are filtered or clipped (use `setWorkspace()` for an independent extent).
     *
     * @param params - File URL or array, table name, and optional geometry field mapping.
     * @returns The created JSON table metadata, including a renderable `type` when geometry is materialized.
     * @throws If the database is not initialized, both `jsonFileUrl` and `jsonObject` are provided, or geometry creation fails.
     * @example
     * const table = await db.loadJson({
     *   jsonFileUrl: '/data/events.json',
     *   outputTableName: 'events',
     *   geometryColumns: { wktColumnName: 'wkt' },
     * });
     */
    async loadJson(params: LoadJsonParams): Promise<JsonTable> {
        if (!this.db || !this.conn || !this.loadJsonUseCase)
            throw new Error('Database not initialized. Please call init() first.');

        return this.loadVectorTable(() => this.loadJsonUseCase!.exec({
            ...params,
            workspace: this.currentWorkspace,
            workspaceCrs: this.getCurrentWorkspaceData().crs,
        }));
    }

    /**
     * Extracts a thematic layer (roads, buildings, parks, water, surface) from a loaded raw OSM table.
     *
     * Internal helper used by `loadOsm()`.
     *
     * @param params - OSM table name, layer type, and optional bounding box for cropping.
     * @returns The created layer table metadata.
     * @throws If the database is not initialized, the OSM table is missing, or the table is not a raw OSM table.
     */
    private async loadOsmLayer(params: LoadOsmLayerParams & { workspaceCrs?: string }): Promise<OsmLayerTable> {
        if (!this.db || !this.conn || !this.loadOsmLayerUseCase)
            throw new Error('Database not initialized. Please call init() first.');

        const osmTable = this.getTablesMetadata().find((t) => t.name === params.osmInputTableName);
        if (!osmTable) throw new Error(`Table ${params.osmInputTableName} not found.`);
        if (!(osmTable.source === 'osm' && osmTable.type === undefined))
            throw new Error(`Table ${params.osmInputTableName} is not a raw OSM table.`);

        const workspaceData = this.getCurrentWorkspaceData();
        const previousWorkspace = this.snapshotWorkspaceData(workspaceData);
        try {
            const table = await this.loadOsmLayerUseCase.exec({
                ...params,
                workspace: this.currentWorkspace,
                workspaceCrs: params.workspaceCrs ?? workspaceData.crs,
            });
            this.registerTable(table);
            // Surface linework is normalized once it has been polygonized by loadOsm.
            if (table.type !== 'surface') await this.normalizeGeometryPrecision(table);

            return await this.initializeSpatialMetadata(table);
        } catch (error) {
            Object.assign(workspaceData, previousWorkspace);
            throw error;
        }
    }

    /**
     * Loads a GeoJSON FeatureCollection as a spatial layer. The first geometry table loaded into a workspace sets its
     * spatial extent; subsequent geometry tables are filtered or clipped to that extent (use `setWorkspace()` for an independent extent).
     *
     * Building features keep their own identity and original parts; independent GeoJSON
     * features are never clustered merely because their geometries overlap.
     *
     * @param params - File URL or object, table name, and layer type.
     * @returns The created custom layer table metadata.
     * @throws If the database is not initialized, or the GeoJSON is not a FeatureCollection.
     * @example
     * const neighborhoods = await db.loadGeojson({
     *   geojsonFileUrl: '/data/neighborhoods.geojson',
     *   outputTableName: 'neighborhoods',
     *   layerType: 'parks',
     * });
     */
    async loadGeojson(params: LoadGeojsonParams): Promise<GeojsonTable> {
        if (
            !this.db ||
            !this.conn ||
            !this.loadGeojsonUseCase ||
            !this.getLayerBboxUseCase
        )
            throw new Error('Database not initialized. Please call init() first.');

        const workspace = this.currentWorkspace;
        const load = await this.loadGeojsonUseCase.prepare({
            ...params, workspace, workspaceCrs: this.getCurrentWorkspaceData().crs,
        });
        if (workspace !== this.currentWorkspace) throw new Error('Workspace changed during GeoJSON loading.');
        return this.loadVectorTable(load);
    }

    /**
     * Derive a layer in the workspace CRS with explicit identity semantics.
     * For splits and groups, getLayer returns the source IDs on each new feature.
     * A join that duplicates an entity cannot preserve identity.
     */
    async deriveLayer(params: DeriveLayerParams): Promise<Table> {
        const { conn, rawQueryUseCase: sql, getLayerUseCase: layers, currentWorkspace: workspace } = this;
        if (!conn || !sql || !layers) throw new Error('Database not initialized. Please call init() first.');
        const source = this.getTablesMetadata().find(t => t.name === params.sourceTableName);
        if (!source || !isVectorTable(source) || !this.tableHasGeometry(source)) {
            throw new TypeError('A derived layer requires a vector source.');
        }
        const { identity } = params;
        const query = derivedQuery(params, source, workspace);
        sql.validate(query);
        await layers.ensureTableIds(source, workspace);
        return this.loadVectorTable(async () => {
            const result = await sql.exec(query, workspace) as Table;
            if (!result.columns.some(c => c.name === 'geometry' && c.type === 'GEOMETRY')) {
                throw new TypeError('A derived layer requires a GEOMETRY column named geometry.');
            }
            const table = qualifySqlTable(workspace, result.name);
            const invalid = identity === 'preserve'
                ? `SELECT 1 FROM ${table} GROUP BY ${AUTK_ID_COLUMN}
                   HAVING ${AUTK_ID_COLUMN} IS NULL OR count(*) > 1 LIMIT 1`
                : `SELECT 1 FROM ${table} WHERE ${AUTK_SOURCE_IDS_COLUMN} IS NULL
                   OR list_count(${AUTK_SOURCE_IDS_COLUMN}) <> len(${AUTK_SOURCE_IDS_COLUMN}) LIMIT 1`;
            if ((await conn.query(invalid)).numRows) {
                throw new Error('Missing or duplicate source identity in derived layer.');
            }
            await layers.ensureTableIds(result, workspace);
            return result;
        }, false);
    }

    /**
     * Loads a GeoTIFF raster as a compact raster table with metadata and flat in-memory band arrays.
     *
     * Large rasters are downsampled when needed so browser memory use stays bounded.
     *
     * @param params - File URL or ArrayBuffer, table name, and optional CRS override.
     * @returns The created GeoTIFF table metadata.
     * @throws If the database is not initialized or if the input sources are invalid.
     * @example
     * const raster = await db.loadGeoTiff({
     *   geotiffFileUrl: '/data/lst.tif',
     *   outputTableName: 'temperature',
     * });
     */
    async loadGeoTiff(params: LoadGeoTiffParams): Promise<GeotiffTable> {
        if (!this.db || !this.conn || !this.loadGeoTiffUseCase)
            throw new Error('Database not initialized. Please call init() first.');

        const workspaceData = this.getCurrentWorkspaceData();
        const hasWorkspaceContext = Boolean(workspaceData.workspaceBoundingBox);
        const previousWorkspace = this.snapshotWorkspaceData(workspaceData);
        const previousPayload = this.rasterStore.get(this.currentWorkspace, params.outputTableName);
        try {
            const table = await this.loadGeoTiffUseCase.exec({
                ...params,
                workspace: this.currentWorkspace,
                workspaceCrs: workspaceData.crs,
            });
            this.registerTable(table);
            if (hasWorkspaceContext) {
                await this.applyWorkspaceConstraints(table.name);
            }

            return await this.initializeSpatialMetadata(table);
        } catch (error) {
            Object.assign(workspaceData, previousWorkspace);
            if (previousPayload) {
                this.rasterStore.set(this.currentWorkspace, params.outputTableName, previousPayload);
            } else {
                this.rasterStore.delete(this.currentWorkspace, params.outputTableName);
            }
            throw error;
        }
    }

    /**
     * Exports a compact raster table as a packed raster FeatureCollection for rendering.
     *
     * This applies to GeoTIFF rasters and compact heatmap rasters.
     * The returned feature contains flat band arrays (`band_1`, `band_2`, ...) and raster resolution metadata.
     * Pass one of the band ids as the raster property selector in `AutkMap.loadCollection()`.
     *
     * @param tableName - Name of the compact raster table.
     * @returns A FeatureCollection with a single feature containing flat band arrays and resolution metadata.
     * @throws If the database is not initialized, the table is missing, or it is not a compact raster table.
     * @example
     * const fc = await db.getRaster('temperature');
     * map.loadCollection('temperature', {
     *   collection: fc,
     *   type: 'raster',
     *   property: 'band_1',
     * });
     */
    async getRaster(tableName: string): Promise<FeatureCollection<null>> {
        if (!this.db || !this.conn || !this.getRasterUseCase)
            throw new Error('Database not initialized. Please call init() first.');

        const table = this.getTablesMetadata().find((t) => t.name === tableName);
        if (!table || !isRasterTable(table) || this.tableHasGeometry(table))
            throw new Error(`Table ${tableName} is not a compact raster table.`);

        return this.getRasterUseCase.exec(tableName, this.currentWorkspace);
    }

    /**
     * Exports a loaded layer as a GeoJSON FeatureCollection with an automatically computed bounding box.
     *
     * The bbox is resolved from the immutable workspace bounds, then the layer's own bounds.
     *
     * @param layerTableName - Name of the layer table to export.
     * @param options - Optional stored-feature filter and per-OSM-element export. Filtering preserves the original layer bounds.
     * @returns A FeatureCollection with `bbox` when workspace or nonempty layer bounds are available.
     * @throws If the database is not initialized, the table is missing, or it is not a layer table.
     * @example
     * const buildings = await db.getLayer('osm_buildings');
     * map.loadCollection('buildings', { collection: buildings, type: 'buildings' });
     */
    async getLayer(layerTableName: string, options: GetLayerOptions = {}): Promise<LayerCollection> {
        if (!this.db || !this.conn || !this.getLayerUseCase)
            throw new Error('Database not initialized. Please call init() first.');

        const layerTable = this.getTablesMetadata().find((t) => t.name === layerTableName);
        if (!layerTable) throw new Error(`Table ${layerTableName} not found.`);
        if (!isRenderableTable(layerTable) && !isVectorTable(layerTable)) throw new Error(`Table ${layerTableName} is not a renderable layer.`);

        // Validate before any query, including lazy identity initialization.
        const { filter, osmElements } = options;
        const condition = filter === undefined ? undefined : layerFilterSql(layerTable, filter);
        if (layerTable.type === 'raster' && !this.tableHasGeometry(layerTable)) {
            // A GeoTIFF table already has the bbox of its own extent from getRaster(). The workspace
            // box would stretch it over the wrong area, and there are no geometries to measure.
            return await this.getRaster(layerTableName);
        }

        const workspace = this.currentWorkspace;
        const workspaceData = this.getCurrentWorkspaceData();
        await this.getLayerUseCase.ensureTableIds(layerTable, workspace);
        const featureCollection = await this.getLayerUseCase.exec(layerTable, workspace, { osmElements, condition });
        if (workspaceData.workspaceBoundingBox) {
            featureCollection.bbox = [
                workspaceData.workspaceBoundingBox.minLon,
                workspaceData.workspaceBoundingBox.minLat,
                workspaceData.workspaceBoundingBox.maxLon,
                workspaceData.workspaceBoundingBox.maxLat,
            ];
        } else {
            const layerBoundingBox = this.tableHasGeometry(layerTable)
                ? (await this.refreshStoredBoundingBox(layerTableName)).boundingBox
                : await this.getBoundingBoxFromLayer(layerTableName);
            if (layerBoundingBox) {
                featureCollection.bbox = [
                    layerBoundingBox.minLon,
                    layerBoundingBox.minLat,
                    layerBoundingBox.maxLon,
                    layerBoundingBox.maxLat,
                ];
            }
        }

        return featureCollection;
    }

    /**
     * Computes the bounding box of a layer from its geometry column.
     *
     * @param layerName - Name of the layer table.
     * @returns The layer bounding box.
     * @throws If the database is not initialized, the table is missing, or it has no geometry column.
     * @example
     * const bbox = await db.getBoundingBoxFromLayer('osm_buildings');
     * console.log(bbox.minLon, bbox.maxLon);
     */
    async getBoundingBoxFromLayer(layerName: string): Promise<BoundingBox> {
        if (!this.db || !this.conn || !this.getLayerBboxUseCase)
            throw new Error('Database not initialized. Please call init() first.');

        const layerTable = this.getTablesMetadata().find((t) => t.name === layerName);
        if (!layerTable) throw new Error(`Table ${layerName} not found.`);

        const hasGeometry = layerTable.columns.find((column) => column.type === 'GEOMETRY');
        if (!hasGeometry) {
            throw new Error(
                `Table ${layerName} does not have a geometry column. This method only works with layer tables that contain geometries.`,
            );
        }

        if (layerTable.boundingBox) {
            return layerTable.boundingBox;
        }

        const boundingBox = await this.getLayerBboxUseCase.exec({
            layerTableName: layerName,
            workspace: this.currentWorkspace,
        });
        layerTable.boundingBox = boundingBox;
        return boundingBox;
    }

    /**
     * Returns metadata for all vector layers in the current workspace.
     *
     * @returns Filtered array of vector layer metadata.
     * @throws If the active workspace is missing from the internal registry.
     * @example
     * const layers = db.getLayersMetadata();
     * for (const l of layers) await map.loadCollection(l.name, { collection: await db.getLayer(l.name), type: l.type });
     */
    getLayersMetadata(): Array<Table & { type: Exclude<LayerType, 'raster'> }> {
        return this.getTablesMetadata().filter((table): table is Table & { type: Exclude<LayerType, 'raster'> } => {
            return isRenderableTable(table) && isVectorTable(table) && !this.getCurrentWorkspaceData().internalLayerNames?.includes(table.name);
        });
    }

    /**
     * Returns metadata for all raster tables in the current workspace.
     *
     * @returns Filtered array of raster table metadata.
     * @throws If the active workspace is missing from the internal registry.
     */
    getRastersMetadata(): Array<Table & { type: 'raster' }> {
        return this.getTablesMetadata().filter((table): table is Table & { type: 'raster' } => {
            return isRasterTable(table);
        });
    }

    /**
     * Reads all rows from a table as plain JavaScript objects.
     *
     * @param tableName - Table name.
     * @returns Array of plain objects where each object represents one row.
     * @throws If the database is not initialized or the table is not found.
     * @example
     * const rows = await db.getTable('stations');
     * console.log(rows[0]);
     */
    async getTable(tableName: string): Promise<GetTableOutput> {
        if (!this.db || !this.conn || !this.getTableUseCase)
            throw new Error('Database not initialized. Please call init() first.');

        const table = this.getTablesMetadata().find((t) => t.name === tableName);
        if (!table) throw new Error(`Table ${tableName} not found.`);

        return this.getTableUseCase.exec(tableName, this.currentWorkspace);
    }

    /**
     * Atomically apply Core property edits by stored session ID on a JSON-backed vector layer.
     * The counts describe distinct targeted and changed features. No rows are inserted.
     * Read the layer first and use its current session IDs. The caller owns write ordering.
     */
    async patchProperties({ tableName, changes }: {
        tableName: string;
        changes: readonly PropertyEdit[];
    }): Promise<{ matched: number; changed: number }> {
        if (!this.db || !this.conn) throw new Error('Database not initialized. Please call init() first.');
        const table = this.getTablesMetadata().find(t => t.name === tableName);
        if (!table) throw new Error(`Table ${tableName} not found.`);
        return patchProperties(this.db, this.currentWorkspace, table, changes);
    }

    /**
     * Updates an existing table with new data using a replace or record-level update strategy.
     *
     * @param params - Table name, data, strategy (`'replace'` or `'update'`), and optional `idColumn` for update strategy.
     * @returns The updated table with refreshed column metadata.
     * @throws If the database is not initialized, the table is missing, or `idColumn` is required but omitted.
     * @example
     * await db.updateTable({
     *   tableName: 'stations',
     *   data: updatedRows,
     *   strategy: 'replace',
     * });
     */
    async updateTable(params: Omit<UpdateTableParams, 'workspace'>): Promise<Table> {
        if (!this.db || !this.conn || !this.updateTableUseCase || !this.getLayerUseCase)
            throw new Error('Database not initialized. Please call init() first.');

        const table = this.getTablesMetadata().find((t) => t.name === params.tableName);
        if (!table) throw new Error(`Table ${params.tableName} not found.`);

        const { tableName, strategy } = params;
        const apply = this.updateTableUseCase.prepare({ ...params, workspace: this.currentWorkspace }, table);
        if (strategy === 'update') await this.getLayerUseCase.ensureTableIds(table, this.currentWorkspace);
        const workspaceData = this.getCurrentWorkspaceData();
        const previous = this.snapshotWorkspaceData(workspaceData);
        await this.conn.query('BEGIN TRANSACTION');
        try {
            const result = await apply();
            const tableIndex = workspaceData.tables.findIndex((t) => t.name === tableName);
            if (tableIndex !== -1) workspaceData.tables[tableIndex] = result.table;
            if (result.table.source === 'osm' && result.table.columns.some(column => column.name === OSM_ELEMENT_METADATA_COLUMN && column.type === 'JSON')) {
                // An arbitrary user update can change source identity, tags or component order.
                await this.conn.query(`UPDATE ${qualifySqlTable(this.currentWorkspace, tableName)}
                    SET ${OSM_ELEMENT_METADATA_COLUMN} = NULL`);
            }
            await this.normalizeGeometryPrecision(result.table);
            const updated = await this.initializeSpatialMetadata(result.table);
            await this.conn.query('COMMIT');
            return updated;
        } catch (error) {
            await this.conn.query('ROLLBACK');
            Object.assign(workspaceData, previous);
            throw error;
        }
    }

    /**
     * Performs a spatial join between two tables using predicates like INTERSECT or NEAR.
     *
     * The join always modifies the root table in place using a LEFT join.
     *
     * @param params - Root and join table names, spatial predicate, optional near distance, and optional grouping.
     * @returns The updated root table.
     * @throws If the database is not initialized.
     * @example
     * await db.spatialQuery({
     *   tableRootName: 'roads',
     *   tableJoinName: 'lst',
     *   near: { distance: 1000 },
     * });
     */
    async spatialQuery(params: SpatialQueryParams): Promise<Table> {
        if (!this.db || !this.conn || !this.spatialJoinUseCase)
            throw new Error('Database not initialized. Please call init() first.');

        const workspace = this.currentWorkspace;
        const workspaceData = this.getCurrentWorkspaceData();
        const root = workspaceData.tables.find(item => item.name === params.tableRootName);
        if (root) await this.getLayerUseCase?.ensureTableIds(root, workspace);
        const table = await this.spatialJoinUseCase.exec(params, workspaceData.tables, workspace, workspaceData);
        workspaceData.tables = workspaceData.tables.map((t) => (t.name === table.name ? table : t));

        return table;
    }

    /**
     * Executes one SELECT/CTE query against the current workspace. This is not a sandbox for untrusted SQL;
     * SELECT expressions and table functions can access external resources or have side effects.
     *
     * @param params - SQL query string and optional output configuration to create a table from the result.
     * @returns The raw query result, or a Table if `output.type` is `'CREATE_TABLE'`.
     * @throws If the database is not initialized, the SQL is not an accepted single query, or the output table identifier is invalid.
     * @example
     * const result = await db.rawQuery({
     *   query: 'SELECT COUNT(*) as cnt FROM manhattan_buildings',
     * });
     */
    async rawQuery<T = RawQueryOutput>(params: RawQueryParams): Promise<T | Table> {
        if (!this.db || !this.conn || !this.rawQueryUseCase)
            throw new Error('Database not initialized. Please call init() first.');

        if (params.output.type === 'CREATE_TABLE') {
            this.rawQueryUseCase.validate(params);
            return this.loadVectorTable(async () => await this.rawQueryUseCase!.exec(params, this.currentWorkspace) as Table, false);
        }
        return await this.rawQueryUseCase.exec(params, this.currentWorkspace) as unknown as T;
    }

    /**
     * Drops a table from DuckDB and unregisters it from the active workspace.
     *
     * Keeps the in-memory workspace registry aligned with the physical schema after a table is removed.
     *
     * @param tableName - Name of the table to remove.
     * @returns Resolves when the table has been dropped and unregistered.
     * @throws If the database is not initialized.
     * @example
     * await db.removeLayer('osm_raw');
     */
    async removeLayer(tableName: string): Promise<void> {
        if (!this.conn || !this.dropTableUseCase)
            throw new Error('Database not initialized. Please call init() first.');

        const result = await this.dropTableUseCase.exec({ tableName, workspace: this.currentWorkspace });
        if (!result.success) {
            throw new Error(result.message);
        }

        const workspaceData = this.getCurrentWorkspaceData();
        const droppedTable = workspaceData.tables.find((t) => t.name === tableName);
        if (droppedTable && isRasterTable(droppedTable) && !this.tableHasGeometry(droppedTable)) {
            this.rasterStore.delete(this.currentWorkspace, tableName);
        }
        workspaceData.tables = workspaceData.tables.filter((t) => t.name !== tableName);
        workspaceData.internalLayerNames = workspaceData.internalLayerNames?.filter(name => name !== tableName);
        if (workspaceData.workspaceCropLayer === tableName) {
            workspaceData.workspaceCropLayer = null;
        }
    }

    /**
     * Builds a heatmap table by creating a grid internally and aggregating source values into its cells.
     *
     * Uses the cached workspace bounding box as the grid extent, runs a NEAR spatial aggregation into the generated grid, then rewrites the result as raster-band properties.
     *
     * @param params - Source table, NEAR settings, grid configuration, and aggregation method.
     * @returns The resulting heatmap table metadata.
     * @throws If the database is not initialized, if the workspace has no bounding box, or if the source table is missing.
     * @example
     * const heatmap = await db.buildHeatmap({
     *   tableJoinName: 'incidents',
     *   near: { distance: 500 },
     *   outputTableName: 'heatmap_result',
     *   grid: { rows: 50, columns: 50 },
     *   groupBy: [{ column: '*', aggregateFn: 'count' }],
     * });
     */
    async buildHeatmap(params: BuildHeatmapParams): Promise<Table> {
        if (!this.db || !this.conn || !this.buildHeatmapUseCase)
            throw new Error('Database not initialized. Please call init() first.');

        const workspaceData = this.getCurrentWorkspaceData();
        const previousWorkspace = this.snapshotWorkspaceData(workspaceData);
        const previousPayload = this.rasterStore.get(this.currentWorkspace, params.outputTableName);
        try {
            const table = await this.buildHeatmapUseCase.exec(params, workspaceData.tables, workspaceData.workspaceBoundingBox, this.currentWorkspace, workspaceData.crs);
            this.registerTable(table);

            return await this.refreshStoredBoundingBox(table.name);
        } catch (error) {
            Object.assign(workspaceData, previousWorkspace);
            if (previousPayload) {
                this.rasterStore.set(this.currentWorkspace, params.outputTableName, previousPayload);
            } else {
                this.rasterStore.delete(this.currentWorkspace, params.outputTableName);
            }
            throw error;
        }
    }

    // ---- Private methods

    /**
     * Retrieves the cached metadata for the active workspace.
     *
     * Centralizes access to workspace-local tables, CRS settings, and cached extents.
     *
     * @returns The workspace data object for `currentWorkspace`.
     * @throws If the current workspace does not exist in the internal map.
     * @example
     * const data = this.getCurrentWorkspaceData();
     * console.log(data.crs);
     */
    private getCurrentWorkspaceData(): WorkspaceData {
        const data = this.workspaces.get(this.currentWorkspace);
        if (!data) {
            throw new Error(`Workspace '${this.currentWorkspace}' not found. This should not happen.`);
        }
        return data;
    }

    /** Validates the paired CRS and precision-grid workspace contract. */
    private validateWorkspaceConfiguration(configuration: WorkspaceConfiguration): void {
        if (!configuration.crs?.trim() || !Number.isFinite(configuration.precisionGrid) || configuration.precisionGrid <= 0) {
            throw new Error('Workspace crs and precisionGrid must be provided together; precisionGrid must be a finite number greater than zero.');
        }
    }

    /** Snapshots workspace metadata so failed operations can restore in-memory state cleanly. */
    private snapshotWorkspaceData(data: WorkspaceData): WorkspaceData {
        return {
            ...data,
            tables: data.tables.map((table) => ({ ...table })),
            internalLayerNames: data.internalLayerNames ? [...data.internalLayerNames] : undefined,
            workspaceBoundingBox: data.workspaceBoundingBox ? { ...data.workspaceBoundingBox } : undefined,
        };
    }

    /** Loads, normalizes and clips a vector-capable table atomically, restoring metadata on failure. */
    private async loadVectorTable<T extends Table>(load: () => Promise<T>, applyConstraints = true): Promise<T> {
        const workspaceData = this.getCurrentWorkspaceData();
        const hasWorkspaceContext = Boolean(workspaceData.workspaceBoundingBox);
        const previous = this.snapshotWorkspaceData(workspaceData);
        await this.conn!.query('BEGIN TRANSACTION');
        try {
            const table = await load();
            this.registerTable(table);
            await this.normalizeGeometryPrecision(table);
            if (applyConstraints && hasWorkspaceContext) await this.applyWorkspaceConstraints(table.name, false);
            const result = await this.initializeSpatialMetadata(table);
            await this.conn!.query('COMMIT');
            return result;
        } catch (error) {
            await this.conn!.query('ROLLBACK');
            Object.assign(workspaceData, previous);
            throw error;
        }
    }

    /**
     * Applies the workspace grid after CRS transformation, preserving building component indices.
     * Rejects precision grids that collapse a geometry or any indexed building part.
     */
    private async normalizeGeometryPrecision(table: Table): Promise<void> {
        if (!this.tableHasGeometry(table) || table.type === 'raster') return;
        const grid = sqlNumber(this.getCurrentWorkspaceData().precisionGrid);
        const qualifiedTable = qualifySqlTable(this.currentWorkspace, table.name);
        // Reducing a whole collection could dissolve overlapping parts or remove indices.
        const reduced = table.type === 'buildings'
            ? `CASE WHEN geometry IS NULL THEN NULL
                WHEN ST_GeometryType(geometry) IN ('POINT', 'MULTIPOINT') THEN ST_ReducePrecision(geometry, ${grid})
                ELSE ST_GeomFromGeoJSON(json_object('type', 'GeometryCollection', 'geometries',
                to_json(list_transform(CAST(CASE WHEN ST_GeometryType(geometry) = 'GEOMETRYCOLLECTION'
                    THEN ST_AsGeoJSON(geometry)->'geometries' ELSE json_array(CAST(ST_AsGeoJSON(geometry) AS JSON)) END AS JSON[]),
                    part -> CAST(ST_AsGeoJSON(ST_ReducePrecision(ST_GeomFromGeoJSON(part), ${grid})) AS JSON))))) END`
            : `ST_ReducePrecision(geometry, ${grid})`;
        const invalid = await this.conn!.query(table.type === 'buildings'
            ? `SELECT 1 FROM ${qualifiedTable},
                UNNEST(CAST(ST_AsGeoJSON(${reduced})->'geometries' AS JSON[])) t(part)
                WHERE geometry IS NOT NULL AND NOT ST_IsEmpty(geometry)
                  AND (ST_IsEmpty(ST_GeomFromGeoJSON(part)) OR NOT ST_IsValid(ST_GeomFromGeoJSON(part))) LIMIT 1`
            : `SELECT 1 FROM ${qualifiedTable} WHERE geometry IS NOT NULL AND NOT ST_IsEmpty(geometry)
                AND (ST_IsEmpty(${reduced}) OR NOT ST_IsValid(${reduced})) LIMIT 1`);
        if (invalid.numRows > 0) {
            throw new Error(`Workspace precisionGrid ${grid} collapses or invalidates ${table.type === 'buildings' ? 'a building part' : 'a geometry'} in ${table.name}; use a finer grid in a new workspace.`);
        }
        await this.conn!.query(`UPDATE ${qualifiedTable}
            SET geometry = ${reduced}
            WHERE geometry IS NOT NULL AND NOT ST_IsEmpty(geometry)`);
    }

    /**
     * Returns whether the table currently stores geometry data.
     */
    private tableHasGeometry(table: Table): boolean {
        return table.columns.some((column) => column.type === 'GEOMETRY');
    }

    /**
     * Returns whether the table should define the workspace crop layer.
     */
    private isPolygonalTable(table: Table): boolean {
        return table.type === 'surface'
            || table.type === 'parks'
            || table.type === 'water'
            || table.type === 'buildings'
            || table.type === 'polygons';
    }

    /**
     * Returns whether clipping should crop geometry or only filter rows.
     */
    private shouldCropGeometry(table: Table): boolean {
        return table.type !== 'points' && table.type !== 'buildings' && table.type !== 'raster';
    }

    /**
     * Applies the current workspace bounding-box filter and optional crop layer to a loaded table.
     */
    private async applyWorkspaceConstraints(tableName: string, transactional = true): Promise<void> {
        const workspaceData = this.getCurrentWorkspaceData();
        const table = workspaceData.tables.find((item) => item.name === tableName);
        if (!table || !this.tableHasGeometry(table) || !workspaceData.workspaceBoundingBox) return;

        const rowsBefore = await this.countRows(tableName);
        if (transactional) await this.conn!.query('BEGIN TRANSACTION');
        try {
            await this.clipLayerToBoundingBox(
                tableName,
                workspaceData.workspaceBoundingBox,
                this.currentWorkspace,
            );
            if (workspaceData.workspaceCropLayer && workspaceData.workspaceCropLayer !== tableName) {
                await this.clipLayerToLayer(
                    tableName,
                    workspaceData.workspaceCropLayer,
                    this.currentWorkspace,
                    this.shouldCropGeometry(table),
                    false,
                );
            }
            if (transactional) await this.conn!.query('COMMIT');
        } catch (error) {
            if (transactional) await this.conn!.query('ROLLBACK');
            throw error;
        }

        // Clipping is expected (an OSM load is cut to the workspace on purpose), so only a table that ends up with
        // nothing is reported: that is almost never intended, and nothing else says why a layer later draws empty.
        if (rowsBefore > 0 && (await this.countRows(tableName)) === 0) {
            console.warn(
                `Table "${tableName}" is empty after being clipped to the workspace extent (it had ${rowsBefore} row(s)). ` +
                'The first geometry table loaded into a workspace sets the extent, and every later table is cut to it, ' +
                'so load a table that covers the others first, or put the tables in separate workspaces.'
            );
        }
    }

    /** Number of rows of a table of the current workspace. */
    private async countRows(tableName: string): Promise<number> {
        const result = await this.conn!.query(`SELECT COUNT(*) AS n FROM ${qualifySqlTable(this.currentWorkspace, tableName)}`);
        return Number(result.toArray()[0].n);
    }

    /**
     * Computes and stores the bounding box for a geometry-bearing table.
     */
    private async refreshStoredBoundingBox(tableName: string): Promise<Table> {
        if (!this.conn || !this.getLayerBboxUseCase) {
            throw new Error('Database not initialized. Please call init() first.');
        }

        const workspaceData = this.getCurrentWorkspaceData();
        const table = workspaceData.tables.find((item) => item.name === tableName);
        if (!table) throw new Error(`Table ${tableName} not found.`);
        if (!this.tableHasGeometry(table)) return table;

        const nonempty = await this.conn.query(`
            SELECT 1 FROM ${qualifySqlTable(this.currentWorkspace, tableName)}
            WHERE geometry IS NOT NULL AND NOT ST_IsEmpty(geometry) LIMIT 1
        `);
        if (nonempty.numRows === 0) {
            table.boundingBox = undefined;
            return table;
        }

        table.boundingBox = await this.getLayerBboxUseCase.exec({
            layerTableName: tableName,
            workspace: this.currentWorkspace,
        });

        return table;
    }

    /**
     * Initializes immutable workspace bounds from the first geometry-bearing table and stores the table bbox.
     */
    private async initializeSpatialMetadata<T extends Table>(table: T): Promise<T> {
        if (!this.tableHasGeometry(table)) return table;

        const tableWithBoundingBox = await this.refreshStoredBoundingBox(table.name) as T;
        const workspaceData = this.getCurrentWorkspaceData();
        // A replaced crop table must not turn into an empty mask for subsequent imports.
        if (workspaceData.workspaceCropLayer === table.name &&
            (!tableWithBoundingBox.boundingBox || !this.isPolygonalTable(tableWithBoundingBox))) {
            workspaceData.workspaceCropLayer = null;
        }
        if (!workspaceData.workspaceBoundingBox && tableWithBoundingBox.boundingBox) {
            workspaceData.workspaceBoundingBox = tableWithBoundingBox.boundingBox;
            if (this.isPolygonalTable(tableWithBoundingBox)) {
                workspaceData.workspaceCropLayer = tableWithBoundingBox.name;
            }
        }

        return tableWithBoundingBox;
    }

    /**
     * Registers table metadata in the active workspace.
     *
     * Replaces any existing entry with the same name and logs a warning when an overwrite occurs.
     *
     * @param table - The table metadata to register.
     * @returns Nothing.
     * @throws If the active workspace is missing from the internal registry.
     * @example
     * this.registerTable(table);
     */
    private registerTable(table: Table): void {
        const workspaceData = this.getCurrentWorkspaceData();
        const existingIndex = workspaceData.tables.findIndex((t) => t.name === table.name);

        if (existingIndex !== -1) {
            console.warn(`Table '${table.name}' already exists in workspace '${this.currentWorkspace}'. Overwriting...`);
            workspaceData.tables[existingIndex] = table;
        } else {
            workspaceData.tables.push(table);
        }
    }

    /**
     * Filters a layer table to the current workspace bounding box in place.
     */
    private async clipLayerToBoundingBox(
        layerTableName: string,
        boundingBox: BoundingBox,
        workspace: string,
    ): Promise<void> {
        const qualifiedLayer = qualifySqlTable(workspace, layerTableName);
        const envelope = sqlEnvelope(boundingBox);

        await this.conn!.query(`
      DELETE FROM ${qualifiedLayer}
      WHERE NOT ST_Intersects(geometry, ${envelope});
    `);
    }

    /**
     * Filters or crops a layer table to the geometry of another layer.
     */
    private async clipLayerToLayer(
        layerTableName: string,
        cropLayerName: string,
        workspace: string,
        cropGeometry: boolean = true,
        transactional = true,
    ): Promise<void> {
        const qualifiedLayer = qualifySqlTable(workspace, layerTableName);
        const qualifiedCropLayer = qualifySqlTable(workspace, cropLayerName);
        const workspaceData = this.getCurrentWorkspaceData();
        const grid = sqlNumber(workspaceData.precisionGrid);
        const table = workspaceData.tables.find(item => item.name === layerTableName);
        const intersection = 'ST_Intersection(ST_MakeValid(l.geometry), crop.geom)';
        // A GeoJSON table can include points and lines even under an explicit polygon role.
        const polygonIntersection = `ST_CollectionExtract(${intersection}, 3)`;
        let clipped = intersection;
        if (table?.source === 'geojson') {
            clipped = `CASE WHEN ST_GeometryType(l.geometry) IN ('POLYGON', 'MULTIPOLYGON')
                THEN ${polygonIntersection} ELSE ${intersection} END`;
        } else if (table && this.isPolygonalTable(table)) {
            clipped = polygonIntersection;
        }

        if (!cropGeometry && table?.type === 'buildings' && table.source === 'osm') {
            // Only expand buildings that need filtering. Expanding every collection
            // duplicates large JSON payloads and exhausts DuckDB-Wasm memory on city imports.
            const surface = `(SELECT ST_Union_Agg(ST_MakeValid(geometry)) FROM ${qualifiedCropLayer})`;
            if (transactional) await this.conn!.query('BEGIN TRANSACTION');
            try {
                await this.conn!.query(`
      CREATE TEMP TABLE contained_building_parts AS
      WITH parts AS (
        SELECT l.id, p.value AS properties, p.key::INTEGER AS old_index,
          ST_GeomFromGeoJSON(json_extract(ST_AsGeoJSON(l.geometry),
            '$.geometries[' || (p.value->>'geometryIndex') || ']')) AS geometry,
          json_extract(l.${OSM_ELEMENT_METADATA_COLUMN},
            '$[' || (p.value->>'geometryIndex') || ']') AS osm_element
        FROM (SELECT * FROM ${qualifiedLayer} WHERE NOT ST_CoveredBy(geometry, ${surface})) l,
          LATERAL json_each(l.properties, '$.parts') p
      ), retained AS (
        SELECT *, row_number() OVER (PARTITION BY id ORDER BY old_index) - 1 AS geometry_index
        FROM parts
        WHERE ST_CoveredBy(geometry, ${surface})
      )
      SELECT id, ST_GeomFromGeoJSON(json_object('type', 'GeometryCollection',
          'geometries', to_json(list(ST_AsGeoJSON(geometry)::JSON ORDER BY geometry_index)))) AS geometry,
        to_json(list(json_merge_patch(properties, json_object('geometryIndex', geometry_index)) ORDER BY geometry_index)) AS parts,
        to_json(list(json_merge_patch(osm_element, json_object('geometryIndex', geometry_index)) ORDER BY geometry_index)) AS osm_elements
      FROM retained GROUP BY id;
      UPDATE ${qualifiedLayer} AS l SET geometry = p.geometry,
        properties = json_merge_patch(l.properties, json_object('parts', p.parts)),
        ${OSM_ELEMENT_METADATA_COLUMN} = p.osm_elements
      FROM contained_building_parts p WHERE l.id = p.id;
      DELETE FROM ${qualifiedLayer}
      WHERE NOT ST_CoveredBy(geometry, ${surface}) AND id NOT IN (SELECT id FROM contained_building_parts);
      DROP TABLE contained_building_parts;
    `);
                if (transactional) await this.conn!.query('COMMIT');
            } catch (error) {
                if (transactional) await this.conn!.query('ROLLBACK');
                throw error;
            }
            return;
        }

        if (!cropGeometry) {
            await this.conn!.query(`
      DELETE FROM ${qualifiedLayer} AS l
      WHERE l.geometry IS NOT NULL AND NOT EXISTS (
        SELECT 1
        FROM ${qualifiedCropLayer} crop
        WHERE ST_Intersects(l.geometry, ST_MakeValid(crop.geometry))
      );
    `);
            return;
        }

        if (transactional) await this.conn!.query('BEGIN TRANSACTION');
        try {
            await this.conn!.query(`
      DELETE FROM ${qualifiedLayer} AS l
      WHERE l.geometry IS NOT NULL AND NOT EXISTS (
        SELECT 1
        FROM ${qualifiedCropLayer} crop
        WHERE ST_Intersects(l.geometry, ST_MakeValid(crop.geometry))
      );
    `);
            await this.conn!.query(`
      UPDATE ${qualifiedLayer} AS l
      SET geometry = ST_ReducePrecision(${clipped}, ${grid})
      FROM (
        SELECT ST_ReducePrecision(ST_Union_Agg(ST_MakeValid(geometry)), ${grid}) AS geom FROM ${qualifiedCropLayer}
      ) crop
      WHERE ST_Intersects(l.geometry, crop.geom);
    `);
            await this.conn!.query(`DELETE FROM ${qualifiedLayer} WHERE ST_IsEmpty(geometry);`);
            if (transactional) await this.conn!.query('COMMIT');
        } catch (error) {
            if (transactional) await this.conn!.query('ROLLBACK');
            throw error;
        }
    }
}
