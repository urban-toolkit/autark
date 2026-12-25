/**
 * @module TileLayer
 * Map layer that draws web map tiles (satellite imagery, street maps).
 *
 * Each frame the layer selects the tiles the camera sees, asks the
 * {@link TileStore} for them, and draws what has loaded. A tile that is still
 * loading is drawn with its nearest loaded ancestor, so the map never shows
 * holes while the camera moves. The selection and the geometry live in pure
 * modules (`tile-selection`, `tile-frame`); this class only connects them to the
 * map camera and the GPU.
 *
 * People can also select tiles, like the features of other layers. A pick takes
 * the tile the view draws under the pointer, and the selection holds the tiles
 * of one zoom, `pickZoom`, inside it (`tile-set`, `tile-marks`).
 */

import { Camera, DEFAULT_WORKSPACE_CRS, WEB_MERCATOR_MAX_LAT } from '@urban-toolkit/autk-core';

import type { TileCredit } from './attribution';
import { Layer } from './layer';
import { Renderer } from './renderer';
import type { LayerInfo, LayerRenderInfo } from './types-layers';
import { PipelineTiles, TILE_TEXTURE_BYTES_PER_PIXEL } from './pipeline-tiles';
import type { TileTexture } from './pipeline-tiles';
import { buildTileFrame } from './tile-frame';
import type { FrameTile, TileFrame } from './tile-frame';
import { fetchTileImage } from './tile-loader';
import { applyTileTheme } from './tile-theme';
import { isSupportedCrs } from '@urban-toolkit/autk-core';
import { selectAdaptiveTiles, selectTiles } from './tile-selection';
import { lonLatToTileCoord, tileKey, type TileIndex } from './tile-index';
import { buildTileMarks } from './tile-marks';
import { PipelineTileMarks } from './pipeline-tile-marks';
import type { TerrainImageryDetail, TileSelectionOptions } from './tile-selection';
import { MAX_PICK_ZOOM, MAX_SELECTED_TILES, TileSet, numberToTile } from './tile-set';
import { resolveTileSource } from './tile-source';
import type { ResolvedTileSource, TileSource } from './tile-source';
import { TileStore } from './tile-store';
import { groundLonLat } from './tile-view';

/** Options for a {@link TileLayer}. */
export interface TileLayerOptions extends TileSelectionOptions {
    /** Where the tiles come from. */
    source: TileSource;
    /** Coordinate system of the map. Defaults to `'EPSG:3395'`. */
    crs?: string;
    /** Tiles kept in memory. Defaults to 256. */
    maxCachedTiles?: number;
    /** Zoom whose tiles can be selected, from 0 to 26. Defaults to the source's finest zoom, or 26 if that is finer. */
    pickZoom?: number;
}

/** What a position on the canvas points at in a tile layer. */
export interface TilePick {
    /** The tile a pick there takes: the one the view draws, or the tile of `pickZoom` around it when the view is closer. */
    tile: TileIndex;
    /** The tile of `pickZoom` right under the position. */
    hit: TileIndex;
}

/**
 * A snapshot of what a {@link TileLayer} is doing. Reading it changes nothing and asks for no frame.
 * Here the selection means the tiles chosen to draw the last frame, not those that people select.
 */
export interface TileLayerStats {
    /** Whether the layer is drawn. A hidden layer does no work. */
    visible: boolean;
    /** Finest zoom in the last selection, or `null` when nothing was selected. */
    zoom: number | null;
    /** Finest zoom requested before the tile cap, or `null` when nothing was selected. */
    wantedZoom: number | null;
    /** Tiles in the last selection. */
    selectedTiles: number;
    /** True when the selection was cut to the tile cap because even the source's lowest zoom needs more. */
    truncated: boolean;
    /** Selected tiles drawn with their own image. */
    readyTiles: number;
    /** Selected tiles drawn with an ancestor's image while their own loads. */
    fallbackTiles: number;
    /** Selected tiles with no image to draw yet. `ready + fallback + missing` equals `selectedTiles`. */
    missingTiles: number;
    /** Requests loading right now. */
    activeRequests: number;
    /** Requests ready to start, waiting for a free slot. */
    queuedRequests: number;
    /** Tiles waiting out a retry delay after a transient failure. */
    waitingRetries: number;
    /** Tile textures held in memory. */
    cachedTextures: number;
    /** Soft limit on the textures held. */
    cacheLimit: number;
    /** Estimated size of the held textures: their pixels at 4 bytes each. Excludes driver overhead and other resources. */
    textureBytes: number;
    /** Load attempts started over the layer's lifetime, retries included. The browser may answer some from its HTTP cache, so this is not a count of network transfers. */
    requests: number;
    /** Times a tile became wanted again while its texture was still held. */
    cacheReuses: number;
    /** Textures destroyed because the cache needed room. Teardown is not counted. */
    evictions: number;
    /** True when no request is loading, queued or waiting to retry, and the last frame drew every tile that came. */
    idle: boolean;
}

const DEFAULT_CRS: string = DEFAULT_WORKSPACE_CRS;
const MAX_REPORTED_ERRORS = 3;

/** What the last selection holds, kept for {@link TileLayerStats}. */
interface SelectionSummary {
    zoom: number | null;
    wantedZoom: number | null;
    selected: number;
    truncated: boolean;
    ready: number;
    fallback: number;
    missing: number;
}

const NO_SELECTION: SelectionSummary = { zoom: null, wantedZoom: null, selected: 0, truncated: false, ready: 0, fallback: 0, missing: 0 };

const EMPTY_FRAME: TileFrame<TileTexture> = {
    positions: new Float32Array(0),
    texCoords: new Float32Array(0),
    indices: new Uint32Array(0),
    draws: [],
};

/** Layer that draws tiles from a {@link TileSource}. */
export class TileLayer extends Layer {
    private readonly _source: ResolvedTileSource;
    private readonly _crs: string;
    private readonly _options: TileLayerOptions;
    private readonly _getOrigin: () => readonly number[] | undefined;

    private _pipeline: PipelineTiles | null = null;
    private _renderer: Renderer | null = null;
    private _store: TileStore<TileTexture> | null = null;
    private _frame: TileFrame<TileTexture> = EMPTY_FRAME;
    private _underlayFrame: TileFrame<TileTexture> = EMPTY_FRAME;
    private _underlayPipeline: PipelineTiles | null = null;
    private _previousUnderlayTiles: readonly TileIndex[] = [];
    private _reportedErrors = 0;
    private _selection: SelectionSummary = NO_SELECTION;
    /** A tile came that no frame has taken yet, so the last frame may still draw a coarser one in its place. */
    private _hasUndrawnTiles = false;
    /** The tiles the last frame drew, whether or not their images had loaded. */
    private _previousAdaptiveTiles: readonly TileIndex[] = [];

    private _selected: TileSet;
    private _hovered: TileSet;
    /** Built when a tile is first selected or hovered. */
    private _marksPipeline: PipelineTileMarks | null = null;
    private _marksAreDirty = true;
    private _onTerrain = false;

    /**
     * Creates a tile layer. GPU resources are created later, by {@link createPipeline}.
     *
     * @param layerInfo - Layer identity and order.
     * @param layerRenderInfo - Initial render state; only `opacity`, `isSkip`, `isClick` and `isHover` apply.
     * @param options - Source and tuning.
     * @param getOrigin - Reads the map origin when drawing. Returns `undefined` until the map has one.
     * @throws If the source is invalid or the CRS is not supported.
     */
    constructor(
        layerInfo: LayerInfo,
        layerRenderInfo: LayerRenderInfo,
        options: TileLayerOptions,
        getOrigin: () => readonly number[] | undefined,
    ) {
        super(layerInfo, layerRenderInfo);
        this._source = resolveTileSource(options.source);
        this._crs = options.crs ?? DEFAULT_CRS;
        if (!isSupportedCrs(this._crs)) throw new Error(`Unsupported tile CRS: ${this._crs}.`);
        for (const name of ['maxCachedTiles', 'maxTiles'] as const) {
            const value = options[name];
            if (value !== undefined && (!Number.isSafeInteger(value) || value < 1)) {
                throw new Error(`Tile ${name} must be a positive integer.`);
            }
        }
        if (options.zoomBias !== undefined && !Number.isFinite(options.zoomBias)) throw new Error('Tile zoomBias must be finite.');
        if (options.maxDistanceInHeights !== undefined && (!Number.isFinite(options.maxDistanceInHeights) || options.maxDistanceInHeights <= 0)) {
            throw new Error('Tile maxDistanceInHeights must be positive and finite.');
        }
        const { pickZoom = Math.min(this._source.maxZoom, MAX_PICK_ZOOM) } = options;
        if (!Number.isInteger(pickZoom) || pickZoom < 0 || pickZoom > MAX_PICK_ZOOM) {
            throw new Error(`Tile pickZoom must be an integer from 0 to ${MAX_PICK_ZOOM}.`);
        }
        if (layerRenderInfo.opacity !== undefined && (!Number.isFinite(layerRenderInfo.opacity) || layerRenderInfo.opacity < 0 || layerRenderInfo.opacity > 1)) {
            throw new Error('Tile opacity must be between 0 and 1.');
        }
        this._options = options;
        this._getOrigin = getOrigin;
        this._selected = new TileSet(pickZoom);
        this._hovered = new TileSet(pickZoom);
    }

    /** The resolved tile source. */
    get source(): ResolvedTileSource {
        return this._source;
    }

    /** Credits the provider asks for, with links where the provider gives them. */
    get attribution(): readonly TileCredit[] {
        return this._source.attribution;
    }

    /** What the layer is doing now: the last selection, the requests and the cache. Cheap to read; does not trigger rendering. */
    get stats(): TileLayerStats {
        const store = this._store?.stats;
        const { zoom, wantedZoom, selected, truncated, ready, fallback, missing } = this._selection;
        const activeRequests = store?.inFlight ?? 0;
        const queuedRequests = store?.queued ?? 0;
        const waitingRetries = store?.waitingRetries ?? 0;
        return {
            visible: this._layerRenderInfo.isSkip !== true,
            zoom,
            wantedZoom,
            selectedTiles: selected,
            truncated,
            readyTiles: ready,
            fallbackTiles: fallback,
            missingTiles: missing,
            activeRequests,
            queuedRequests,
            waitingRetries,
            cachedTextures: store?.cachedTiles ?? 0,
            cacheLimit: store?.cacheLimit ?? 0,
            textureBytes: store?.readyBytes ?? 0,
            requests: store?.requests ?? 0,
            cacheReuses: store?.cacheReuses ?? 0,
            evictions: store?.evictions ?? 0,
            idle: activeRequests + queuedRequests + waitingRetries === 0 && !this._hasUndrawnTiles,
        };
    }

    /** Tiles waiting or loading, for diagnostics and tests. */
    get pendingTiles(): number {
        return this._store ? this._store.pendingCount + this._store.inFlightCount : 0;
    }

    override get supportsColorMap(): boolean { return false; }

    /** Tiles can be picked on a flat map, not on terrain. */
    override get supportsPicking(): boolean { return !this._onTerrain; }

    /** Tiles can be selected and hovered on a flat map, not on terrain. */
    override get supportsHighlight(): boolean { return !this._onTerrain; }

    /** Zoom whose tiles can be selected. */
    get pickZoom(): number { return this._selected.zoom; }

    /** Numbers of the selected tiles of `pickZoom`. See `tileToNumber`. */
    get highlightedIds(): number[] { return this._selected.numbers(); }

    /** Numbers of the hovered tiles of `pickZoom`. */
    get hoveredIds(): number[] { return this._hovered.numbers(); }

    /**
     * Replaces the selection.
     *
     * @param ids - Numbers of tiles of `pickZoom`. Numbers without a tile are ignored, and too many change nothing.
     */
    override setSelection(ids: readonly number[]): void {
        if (ids.length === 0 && this._selected.size === 0) return;
        const selected = this.tilesOf(ids);
        if (!selected) return;
        this._selected = selected;
        this.markTilesDirty();
    }

    /**
     * Selects every tile of `pickZoom` inside a tile, or drops them all when they are all selected.
     *
     * @param tile - A tile no finer than `pickZoom`.
     * @returns Whether the selection changed. It does not, with a warning, when it would hold too many tiles.
     */
    toggleTile(tile: TileIndex): boolean {
        const included = this._selected.part(tile) !== true;
        if (!this.canHold(this._selected.sizeWith(tile, included))) return false;
        this._selected.fill(tile, included);
        this.markTilesDirty();
        return true;
    }

    /**
     * Replaces the hovered tiles without changing the selection.
     *
     * @param ids - Numbers of tiles of `pickZoom`; an empty array clears them, and too many change nothing.
     */
    setHoveredIds(ids: readonly number[]): void {
        if (ids.length === 0 && this._hovered.size === 0) return;
        const hovered = this.tilesOf(ids);
        if (!hovered) return;
        this._hovered = hovered;
        this.markTilesDirty();
    }

    /**
     * Hovers every tile of `pickZoom` inside a tile: the ones a pick there takes.
     *
     * @param tile - A tile no finer than `pickZoom`, or `null` for none. One that a pick would refuse, because the
     *   selection would hold too many tiles, hovers none.
     * @returns Whether the hovered tiles changed. They do not when {@link setHoveredIds} hovered the same ones before.
     */
    setHoveredTile(tile: TileIndex | null): boolean {
        const next = tile && this._selected.sizeWith(tile, true) <= MAX_SELECTED_TILES ? tile : null;
        if (next ? this._hovered.holdsOnly(next) : this._hovered.size === 0) return false;
        this._hovered = new TileSet(this.pickZoom);
        if (next) this._hovered.fill(next, true);
        this.markTilesDirty();
        return true;
    }

    /**
     * Finds the tiles at a position on the canvas, as the last frame drew them.
     *
     * @param camera - Camera of that frame.
     * @param x - CSS pixels from the left edge of the canvas.
     * @param y - CSS pixels from its top edge.
     * @returns The tiles, or `null` where the view draws none, such as above the horizon of a tilted view.
     */
    pickAt(camera: Camera, x: number, y: number): TilePick | null {
        const renderer = this._renderer;
        const origin = this._getOrigin();
        if (!renderer || !origin) return null;
        const point = groundLonLat(camera, x / renderer.cssWidth, 1 - y / renderer.cssHeight, origin, this._crs);
        // Past the north and south edges of the grid, lonLatToTileCoord answers with the tile at the edge.
        if (!point || Math.abs(point[1]) > WEB_MERCATOR_MAX_LAT) return null;
        const tileAt = (z: number): TileIndex => {
            const at = lonLatToTileCoord(point[0], point[1], z);
            return { z, x: Math.floor(at.x), y: Math.floor(at.y) };
        };
        const drawn = this._previousAdaptiveTiles.find(tile => sameTile(tile, tileAt(tile.z)));
        return drawn ? { tile: tileAt(Math.min(drawn.z, this.pickZoom)), hit: tileAt(this.pickZoom) } : null;
    }

    /**
     * Tells the layer whether the map has terrain. Tiles cannot be selected on it, so the layer gives up Click,
     * Hover and its selection.
     *
     * @param onTerrain - Whether the map has terrain.
     */
    setOnTerrain(onTerrain: boolean): void {
        if (onTerrain) {
            this.setSelection([]);
            this.setHoveredIds([]);
            this.updateLayerRenderInfo({ isClick: false, isHover: false, pickedComps: undefined });
        }
        this._onTerrain = onTerrain;
    }

    /**
     * Whether so many tiles can be selected, or hovered, at once. Logs a warning when they cannot.
     *
     * @param count - Number of tiles of `pickZoom`.
     */
    canHold(count: number): boolean {
        if (count <= MAX_SELECTED_TILES) return true;
        console.warn(`Layer '${this._layerInfo.id}': at most ${MAX_SELECTED_TILES} tiles of zoom ${this.pickZoom} can be selected or hovered at once, so nothing changed.`);
        return false;
    }

    /** The tiles with these numbers, or `null`, with a warning, when they are too many. */
    private tilesOf(ids: readonly number[]): TileSet | null {
        const tiles = new TileSet(this.pickZoom);
        for (const id of ids) {
            if (!Number.isInteger(id) || id < 0 || id >= 4 ** this.pickZoom) continue;
            tiles.fill(numberToTile(id, this.pickZoom), true);
            if (!this.canHold(tiles.size)) return null;
        }
        return tiles;
    }

    private markTilesDirty(): void {
        this._marksAreDirty = true;
        this.notifyChange();
    }

    createPipeline(renderer: Renderer): void {
        const pipeline = new PipelineTiles(renderer);
        this._renderer = renderer;
        this._pipeline = pipeline;
        pipeline.build(this);

        this._store = new TileStore<TileTexture>({
            source: this._source,
            maxCachedTiles: this._options.maxCachedTiles,
            load: async (url, signal) => {
                let bitmap = await fetchTileImage(url, signal);
                try {
                    // A tile cancelled while it downloaded must not cost a texture.
                    signal.throwIfAborted();
                    if (this._source.theme && this._source.theme !== 'original') {
                        const themed = applyTileTheme(bitmap, this._source.theme);
                        bitmap.close();
                        bitmap = themed;
                    }
                    return pipeline.createTileTexture(bitmap);
                } finally {
                    bitmap.close();
                }
            },
            dispose: (value) => value.texture.destroy(),
            sizeOf: (value) => value.width * value.height * TILE_TEXTURE_BYTES_PER_PIXEL,
            onChange: () => {
                this._hasUndrawnTiles = true;
                this.makeLayerDataDirty();
            },
            onError: (tile, error, permanent) => {
                if (this._reportedErrors >= MAX_REPORTED_ERRORS) return;
                this._reportedErrors++;
                const reason = error instanceof Error ? error.message : String(error);
                console.warn(
                    `Tile layer '${this._layerInfo.id}': tile ${tile.z}/${tile.x}/${tile.y} ${permanent ? 'is unavailable' : 'failed to load'}: ${reason}`
                    + (this._reportedErrors === MAX_REPORTED_ERRORS ? ' (further tile errors are not reported)' : ''),
                );
            },
        });
    }

    /**
     * Updates render state. Hiding the layer cancels the work that was in
     * progress, because a hidden layer is skipped by the render loop and would
     * otherwise keep requesting and retrying tiles nobody sees. Ready textures are
     * kept, so showing the layer again draws at once and loads only what is missing.
     */
    override updateLayerRenderInfo(info: Partial<LayerRenderInfo>): void {
        const wasHidden = this._layerRenderInfo?.isSkip === true;
        super.updateLayerRenderInfo(info);
        if (this._layerRenderInfo.isSkip === true && !wasHidden) this.suspend();
    }

    /** Cancels queued, in-flight and waiting requests and retry timers, keeping what has loaded. */
    private suspend(): void {
        this._frame = this._underlayFrame = EMPTY_FRAME;
        this._selection = NO_SELECTION;
        this._hasUndrawnTiles = false;
        this._previousAdaptiveTiles = this._previousUnderlayTiles = [];
        this._store?.update([]);
        this._store?.endFrame();
    }

    override prepareRender(camera: Camera, targetViewport?: readonly [number, number], terrain?: TerrainImageryDetail): void {
        this._frame = this._underlayFrame = EMPTY_FRAME;
        this._selection = NO_SELECTION;
        const store = this._store;
        const origin = this._getOrigin();
        if (!store || !origin || origin.length < 2) return;

        store.beginFrame();

        const renderer = this._renderer;
        const viewport = targetViewport ?? (renderer && renderer.pixelWidth > 0 && renderer.pixelHeight > 0
            ? [renderer.pixelWidth, renderer.pixelHeight] as const : undefined);
        const view = { camera, origin: [origin[0]!, origin[1]!] as const, crs: this._crs, viewport };
        const adaptive = !targetViewport || terrain !== undefined;
        const selection = adaptive
            ? selectAdaptiveTiles(view, this._source, this._options, this._previousAdaptiveTiles, terrain)
            : selectTiles(view, this._source, this._options);
        const tiles = adaptive ? selection?.tiles ?? [] : [];
        this._marksAreDirty ||= !holdSameTiles(tiles, this._previousAdaptiveTiles);
        this._previousAdaptiveTiles = tiles;
        const underlay = terrain
            ? selectAdaptiveTiles({ ...view, camera: terrain.camera, viewport: terrain.viewport },
                this._source, this._options, this._previousUnderlayTiles)
            : null;
        this._previousUnderlayTiles = underlay?.tiles ?? [];
        const wanted = new Map([
            ...(selection?.tiles ?? []), ...(underlay?.tiles ?? []),
        ].map(tile => [tileKey('', tile), tile]));
        store.update([...wanted.values()]);
        this._hasUndrawnTiles = false;

        const items = new Map<string, FrameTile<TileTexture>>();
        let ready = 0;
        let fallbackCount = 0;
        for (const [key, tile] of wanted) {
            const entry = store.get(tile);
            if (entry?.state === 'ready' && entry.value) {
                items.set(key, { tile, ref: entry.value });
                ready++;
                continue;
            }
            const fallback = store.fallbackFor(tile);
            if (fallback?.entry.value) {
                items.set(key, { tile, ref: fallback.entry.value, levels: fallback.levels });
                fallbackCount++;
            }
        }
        this._selection = {
            zoom: selection && underlay ? Math.max(selection.z, underlay.z) : (selection ?? underlay)?.z ?? null,
            wantedZoom: selection && underlay ? Math.max(selection.wantedZoom, underlay.wantedZoom) : (selection ?? underlay)?.wantedZoom ?? null,
            selected: wanted.size,
            truncated: !!(selection?.truncated || underlay?.truncated),
            ready,
            fallback: fallbackCount,
            missing: wanted.size - ready - fallbackCount,
        };
        if (selection) this._frame = buildTileFrame(selection.tiles.flatMap(tile => items.get(tileKey('', tile)) ?? []), this._crs, view.origin);
        if (underlay) this._underlayFrame = buildTileFrame(underlay.tiles.flatMap(tile => items.get(tileKey('', tile)) ?? []), this._crs, view.origin);
        store.endFrame();
    }

    renderPass(camera: Camera, passEncoder: GPURenderPassEncoder): void {
        const pipeline = this._pipeline;
        if (!pipeline) return;

        this._dataIsDirty = false;
        if (this._renderInfoIsDirty) {
            pipeline.updateColorUniforms(this);
            this._underlayPipeline?.updateColorUniforms(this);
            this._marksPipeline?.updateColorUniforms(this);
            this._renderInfoIsDirty = false;
        }
        pipeline.renderFrame(camera, passEncoder, this._frame);
        this.renderMarks(camera, passEncoder);
    }

    /** Draws the selected and hovered tiles, also where no image has loaded yet. A layer without any builds nothing. */
    private renderMarks(camera: Camera, passEncoder: GPURenderPassEncoder): void {
        const origin = this._getOrigin();
        if (!this._renderer || !origin || this._selected.size + this._hovered.size === 0) return;
        if (!this._marksPipeline) {
            const pipeline = new PipelineTileMarks(this._renderer);
            try { pipeline.build(this); }
            catch (error) { pipeline.destroy(); throw error; }
            this._marksPipeline = pipeline;
        }
        if (this._marksAreDirty) {
            this._marksPipeline.setMarks(buildTileMarks(
                this._previousAdaptiveTiles, this._selected, this._hovered, this._crs, [origin[0]!, origin[1]!]));
            this._marksAreDirty = false;
        }
        this._marksPipeline.renderMarks(camera, passEncoder);
    }

    /** Paints the flat imagery behind the terrain mesh with independent per-draw GPU buffers. */
    renderTerrainUnderlay(camera: Camera, passEncoder: GPURenderPassEncoder): void {
        if (!this._renderer || !this._underlayFrame.draws.length) return;
        if (!this._underlayPipeline) {
            const pipeline = new PipelineTiles(this._renderer);
            try { pipeline.build(this); }
            catch (error) { pipeline.destroy(); throw error; }
            this._underlayPipeline = pipeline;
        }
        this._underlayPipeline.renderFrame(camera, passEncoder, this._underlayFrame);
    }

    override destroy(): void {
        this._store?.destroy();
        this._store = null;
        this._frame = this._underlayFrame = EMPTY_FRAME;
        this._underlayPipeline?.destroy();
        this._underlayPipeline = null;
        this._marksPipeline?.destroy();
        this._marksPipeline = null;
        this._pipeline?.destroy();
        this._pipeline = null;
        this._renderer = null;
    }
}

function sameTile(a: TileIndex, b: TileIndex): boolean {
    return a.z === b.z && a.x === b.x && a.y === b.y;
}

/** Whether two lists without repeats hold the same tiles, in any order: a tilted view lists its tiles in another one as it moves. */
function holdSameTiles(a: readonly TileIndex[], b: readonly TileIndex[]): boolean {
    if (a.length !== b.length) return false;
    const keys = new Set(a.map(tile => tileKey('', tile)));
    return b.every(tile => keys.has(tileKey('', tile)));
}
