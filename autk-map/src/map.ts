/**
 * @module AutkMap
 * A WebGPU-based map rendering engine for GeoJSON data.
 *
 * This module defines the `AutkMap` class, which serves as the main controller
 * for rendering, interaction, and layer lifecycle management. It provides
 * high-level APIs for loading GeoJSON feature collections and prebuilt meshes,
 * updating thematic mappings and color configurations, and handling user
 * interactions such as picking and highlighting.
 *
 * The `AutkMap` class integrates a WebGPU renderer, a camera system, a layer
 * manager, and event controllers for keyboard, mouse, and resize events. It
 * also exposes a public event bus for map events (e.g., picking) and a UI
 * controller for managing the map's user interface components.
 */

/// <reference types="@webgpu/types" />

// Keep definitions independent of the map controller to avoid circular layer imports.
import { DEFAULT_LINE_WIDTH } from './types-layers';

import {
    FeatureCollection,
    Geometry,
} from 'geojson';

import {
    Camera,
    DEFAULT_WORKSPACE_CRS,
    ColorMapDomainStrategy,
    ColorMapConfig,
    ColorMap,
    ColorMapInterpolator,
    EventEmitter,
    NamedSelection,
    SelectionEvent,
    samePlace,
    isNumericLike,
    isAutkId,
    ensureAutkIds,
    type IdentifiedCollection,
    validateSuppliedAutkIds,
    type AutkId,
    TriangulatorPoints,
    PolylineBuilder,
    TriangulatorPolygons,
    TriangulatorBuildings,
    TriangulatorRaster,
    heightfieldFromRaster,
    computeOrigin,
    reprojectFeatureCollection,
    crsMetresPerUnit,
    crsScaleAt,
    resolveElevationValidation,
    validateElevationGrid,
    valueAtPath,
    LayerType,
    ResolvedDomain,
    resolveRenderLayerType,
} from '@urban-toolkit/autk-core';

import type { ElevationValidationStats, LonLat } from '@urban-toolkit/autk-core';
import { MapEvent, type CameraPhase, type MapEventRecord, type MapSelectionInput } from './types-events';

import {
    LayerData,
    LayerInfo,
    LayerRenderInfo,
    LayerThematic,
} from './types-layers';

import {
    LoadCollectionParams,
    MapView,
    SetViewParams,
    LoadMeshParams,
    FitBoundsOptions,
    MapBounds,
    MapDrawOptions,
    UpdateColorMapParams,
    UpdateRenderInfoParams,
    UpdateRenderInfoOptions,
    UpdateRasterParams,
    UpdateThematicParams,
    LoadTilesParams,
    LoadTerrainParams,
    MapOptions,
    MapUiConfig,
} from './api';

import { KeyEvents } from './events-key';
import { MouseEvents } from './events-mouse';
import { ResizeEvents } from './events-resize';

import { Renderer } from './renderer';

import { Layer } from './layer';
import { LayerManager } from './layer-manager';
import { groundPoint, initialTileView, localToLonLat, validateTileView, zoomAtDistance } from './tile-view';
import { crsToLonLat, isSupportedCrs, lonLatToCrs } from '@urban-toolkit/autk-core';
import { FrameStats } from './frame-stats';
import type { FrameStatsSnapshot } from './frame-stats';
import type { RasterColorStyle } from './raster-bands';
import { TileLayer } from './layer-tiles';
import type { TileLayerStats } from './layer-tiles';
import { VectorLayer } from './layer-vector';
import { RasterLayer } from './layer-raster';
import { Triangles2DLayer } from './layer-triangles2D';
import { Triangles3DLayer } from './layer-triangles3D';
import { PolylineLayer } from './layer-polyline';
import { composeRgbRaster, isRgbBands, toFloat32Band } from './raster-rgb';
import type { RasterRgbBands, RasterRgbRange } from './raster-rgb';
import { SpriteLayer } from './layer-sprite';
import { MapControlState, type MapControls } from './controls';
import { AutkMapUi, resolveMapUiConfig } from './map-ui';
import { ARROW_STYLE, SelectionOverlay, arrowPaths } from './selection-overlay';
import type { SelectionTool } from './selection-overlay';
import { MapStyle, parseCssColorToRgb, resolveDrawingColor } from './map-style';
import { DrawnShapes, type DrawnShape } from './drawn-shapes';
import { MapCamera } from './map-camera';
import { MapLens } from './map-lens';
import { FlatMapRenderPath } from './map-flat';
import { PipelineBuildingSSAO } from './pipeline-triangle-ssao';
import { featureIdsForComponents, MapPickingController, type PickableLayer } from './map-picking';
import type { TooltipProvider } from './api';
import { TerrainMapRenderPath } from './map-terrain';
import { TileHeightSource } from './height-source-tiles';
import { StaticHeightSource } from './height-source';
import type { TerrainTileStats } from './height-source-tiles';
import { resolveTerrainTileSource } from './terrain-tile-source';
import { mergeCredits } from './attribution';
import type { TileCredit } from './attribution';
import type { TerrainDebugOptions } from './renderer-terrain';

function featureIdsOnly(input: MapSelectionInput): input is readonly AutkId[] {
    return Array.isArray(input) && input.every(isAutkId);
}

/** Elevation tile failures written to the console before further ones are muted. */
const MAX_REPORTED_TERRAIN_ERRORS = 5;

interface CameraFlight {
    cancelFrame?: () => void;
}

/**
 * Main map controller for rendering, interaction, and layer lifecycle.
 *
 * `AutkMap` initializes the renderer, camera, layer manager, and interaction
 * controllers, and exposes high-level APIs for loading and updating layers.
 * 
 * @example
 * const canvas = document.getElementById('map-canvas') as HTMLCanvasElement;
 *
 * const map = new AutkMap(canvas);
 * await map.init();
 * 
 * const geojsonData = { \/* GeoJSON data *\/ };
 * map.loadCollection('my_data', { collection: geojsonData });
 */
export class AutkMap {
    /** View and projection camera. */
    protected _camera!: Camera;
    /** WebGPU renderer. */
    protected _renderer!: Renderer;
    /** Instance-specific semantic map style. */
    protected _style!: MapStyle;
    /** Manages the ordered layer stack. */
    protected _layerManager!: LayerManager;

    /** Keyboard interaction handler. */
    protected _keyEvents!: KeyEvents;
    /** Mouse interaction handler. */
    protected _mouseEvents!: MouseEvents;
    /** Canvas resize handler. */
    protected _resizeEvents!: ResizeEvents;
    /** Public event bus for map events. */
    protected _mapEvents!: EventEmitter<MapEventRecord>;
    private hoverVersion = 0;
    private hovered: { layer: PickableLayer; ids: number[] } | { layer: TileLayer; ids?: never } | null = null;
    private tooltip: { layerId: string; provider: TooltipProvider } | null = null;
    private tooltipElement: HTMLDivElement | null = null;

    /** Map UI controller. */
    protected _ui!: AutkMapUi;
    private readonly controlState = new MapControlState(this);
    /** Explicit, observable controls, also available with all native controls hidden. */
    get controls(): MapControls { return this.controlState; }
    /** Whether floating UI elements should be built during initialization. */
    protected _showUi: boolean = true;
    /** Resolved per-element UI visibility configuration. */
    protected _uiConfig: Required<MapUiConfig> = { menu: true, legend: true, selection: false, selectionFlow: false };
    /** Backing WebGPU canvas. */
    protected _canvas!: HTMLCanvasElement;
    /** Active requestAnimationFrame id: the continuous loop's next frame, or the frame requested in on-demand mode. */
    protected _animationFrameId: number | null = null;
    /** Whether rendering has started in on-demand mode. */
    protected _onDemand: boolean = false;
    private _sceneRenderPending = false;
    private _isInitialized = false;
    /** Indicates whether this map instance has been destroyed. */
    protected _isDestroyed: boolean = false;
    /** Identifies the {@link flyTo} in progress. */
    private _flight: CameraFlight | null = null;
    private _namedSelections: NamedSelection[] = [];
    private _activeNamedSelection: NamedSelection | null = null;
    private _namedSelectionUnsubs = new Map<NamedSelection, () => void>();
    private _selectionOverlay: SelectionOverlay | null = null;
    private _selectionLayers: Layer[] = [];
    private _selectionOutlines: PolylineLayer[] = [];
    /** Flow arrows among the selection layers, by color: their ends in workspace units and the zoom they are sized for. */
    private _selectionArrows: { layer: PolylineLayer; ends: [from: [number, number], to: [number, number]][]; unitsPerPx: number }[] = [];
    private readonly _drawnShapes = new DrawnShapes();
    /** @internal The lens, as pointer events move it. Everyone else uses {@link setLens}. */
    readonly lensTool: MapLens = new MapLens(this);
    private _selectionLayersDirty = false;
    private _selectionTool: SelectionTool = 'none';
    private _nextSelectionIndex = 0;
    private readonly _selectionColor?: string;
    private readonly _selectionDrawing?: MapOptions['selectionDrawing'];
    /** Set after the first render-loop error to deduplicate repeated frame failures. */
    protected _renderErrorLogged: boolean = false;
    /** CPU time and rate of the frames rendered so far. */
    protected _frameStats: FrameStats = new FrameStats();
    /** Flat render path used when terrain mode is disabled. */
    private _flatRenderPath!: FlatMapRenderPath;
    /** Active terrain render path, or `null` while using flat rendering. */
    private _terrainRenderPath: TerrainMapRenderPath | null = null;
    /** Streaming terrain heights of the active terrain path, when it uses tiles. */
    private _terrainTiles: TileHeightSource | null = null;
    /** Credits of the terrain tile source, shown while terrain tiles are active. */
    private _terrainCredits: readonly TileCredit[] = [];
    /** Elevation tile failures reported so far. */
    private _reportedTerrainErrors = 0;
    private _terrainValidation: ElevationValidationStats | null = null;
    /** Shared workspace CRS for normalized data, imagery, and terrain. */
    private _workspaceCrs: string = DEFAULT_WORKSPACE_CRS;
    /** Shared picking coordinator used by both render paths. */
    private _picking!: MapPickingController;
    /** Thematic source used to re-encode vector values when a colormap's domain or kind changes. */
    private _layerFeatures?: WeakMap<Layer, {
        ids: readonly AutkId[];
        components?: VectorLayer['components'];
        componentsById?: Map<AutkId, number[]>;
    }>;
    private _thematicSources?: WeakMap<Layer, UpdateThematicParams>;

    /**
     * Creates an AutkMap instance bound to a canvas element.
     *
     * @param canvas Canvas element used as the WebGPU drawing surface.
     * @param options Workspace CRS and whether floating UI elements are shown.
     * @throws If the workspace CRS is unsupported.
     * @example
     * new AutkMap(canvas, { crs: 'EPSG:3857', showUi: false });
     */
    constructor(canvas: HTMLCanvasElement, options: MapOptions = {}) {
        this._selectionColor = options.selectionColor;
        this._selectionDrawing = options.selectionDrawing;
        if (options.crs !== undefined && !isSupportedCrs(options.crs)) throw new Error("Unsupported workspace CRS.");
        this._workspaceCrs = options.crs ?? DEFAULT_WORKSPACE_CRS;
        this._canvas = canvas;
        this._uiConfig = resolveMapUiConfig(options.showUi);
        this._showUi = this._uiConfig.menu || this._uiConfig.legend || this._uiConfig.selection || this._uiConfig.selectionFlow;
        this._style = new MapStyle();
        this._style.setChangeListener(() => {
            for (const layer of this._layerManager.layers) {
                layer.makeLayerRenderInfoDirty();
            }
            this.requestRender();
        });
        this._renderer = new Renderer(canvas, this._style);
        this._renderer.localLens = id => this.lensTool.localShape(id);
        this._renderer.lensData = id => this.lensTool.data(id);

        this._camera = new MapCamera(() => {
            this.pickVersion++;
            this.resetHover();
            this.requestRender();
        }, () => this._terrainRenderPath?.maxHeight ?? 0);
        this._layerManager = new LayerManager();

        this._keyEvents = new KeyEvents(this);
        this._mouseEvents = new MouseEvents(this, options.pickOn, options.touchOrbit);
        this._resizeEvents = new ResizeEvents(this);
        this._mapEvents = new EventEmitter<MapEventRecord>();
        this._picking = new MapPickingController(this._renderer, this._layerManager, this._mapEvents, () => this.requestPickingFrame(),
            (layer, component) => this.componentsForFeatureIds(layer, featureIdsForComponents(layer, [component])),
            (layer, x, y) => layer.usesGroundLens && this.lensTool.hides(layer.lensId, x, y), () => this.pickVersion);
        this._flatRenderPath = new FlatMapRenderPath(
            this._renderer,
            this._camera,
            this._layerManager,
            this._picking,
            (outlineWidth, unitsPerPx) => this.getSelectionOverlayLayers(outlineWidth, unitsPerPx),
            (pass, ground) => this._drawnShapes.render(this, pass, ground),
        );

        this._ui = new AutkMapUi(this, options.legendContainer, this.controlState);
    }

    /** Coordinate system shared by normalized data, imagery, and terrain. */
    get workspaceCrs(): string { return this._workspaceCrs; }

    /**
     * Sets a geographic center, zoom, bearing and pitch without loading data or changing an existing origin.
     * On an empty map the projected center establishes the shared origin.
     * Omitting the projection keeps the camera's persistent projection.
     * @throws If the center, zoom, bearing, pitch, projection, or viewport is invalid.
     */
    setView(params: SetViewParams): void {
        this.applyView(params);
        this.emitCameraEvent('end', 'api');
    }

    /**
     * The current view, for a link, a saved view, or another map.
     *
     * The center is on the ground plane (`z = 0`), also over terrain, so `setView(getView())` keeps the view.
     *
     * @returns The view, or `null` before the map has an origin and a size, when the camera does not look down at
     *   the ground, under fixed orthographic bounds, or outside the supported geographic view range.
     */
    getView(): MapView | null {
        const { eye, direction, up, projection, framingDistance, fovyRadians, orthographicBounds } = this._camera.saveState();
        const cssHeight = this.canvas.clientHeight;
        if (!this._layerManager.hasOrigin || !this.canvas.clientWidth || !cssHeight || orthographicBounds || !(direction[2] < -1e-6)) return null;
        const toGround = -eye[2]! / direction[2];
        if (!(toGround > 0)) return null;
        const [ox, oy] = this._layerManager.origin;
        const point: [number, number] = [eye[0]! + direction[0] * toGround + ox, eye[1]! + direction[1] * toGround + oy];
        try {
            const [longitude, latitude] = crsToLonLat(this._workspaceCrs, ...point);
            const center = { longitude, latitude };
            const distance = projection === 'orthographic' ? framingDistance : toGround;
            const zoom = zoomAtDistance(this._workspaceCrs, point, distance, cssHeight, fovyRadians, 256);
            validateTileView(center, zoom);
            const bearing = Math.atan2(up[0]!, up[1]!) * 180 / Math.PI;
            const pitch = Math.atan2(up[2]!, -direction[2]) * 180 / Math.PI;
            if (!Number.isFinite(bearing) || !(pitch >= 0 && pitch < 90)) return null;
            return { center, zoom, bearing, pitch };
        } catch {
            return null; // Navigation can move outside the CRS or tile zoom range.
        }
    }

    /**
     * Moves smoothly to a view, turning the shorter way around. A user gesture or another view call ends the flight where it is.
     *
     * @param params View to fly to, as for {@link AutkMap.setView}.
     * @param options `duration` in milliseconds, 300 by default.
     * @returns Resolves when the flight ends, whether it arrived or was interrupted.
     * @throws If the view or duration is invalid.
     */
    async flyTo(params: SetViewParams, { duration = 300 }: { duration?: number } = {}): Promise<void> {
        if (!(duration >= 0) || !Number.isFinite(duration)) throw new Error('Flight duration must be finite and nonnegative.');
        if (this._isDestroyed) return;
        const destination = { ...params, center: { ...params.center } };
        const from = this.getView();
        if (!from || duration === 0) return this.setView(destination);
        this.resolveView(destination);
        const { center, zoom = 12, bearing = 0, pitch = 0, projection } = destination;
        const turn = ((bearing - from.bearing + 180) % 360 + 360) % 360 - 180;

        // A synchronous camera listener can replace this flight, even during 'start'.
        this.cancelFlight();
        const flight: CameraFlight = {};
        this._flight = flight;
        try {
            this.emitCameraEvent('start', 'api');
            const start = performance.now();
            while (this._flight === flight) {
                const now = await new Promise<number>(resolve => {
                    const id = requestAnimationFrame(resolve);
                    flight.cancelFrame = () => {
                        cancelAnimationFrame(id);
                        resolve(0);
                    };
                });
                flight.cancelFrame = undefined;
                if (this._flight !== flight) return;
                const progress = Math.min(1, Math.max(0, now - start) / duration);
                if (progress === 1) return this.setView(destination);
                const eased = progress * progress * (3 - 2 * progress);
                const mix = (a: number, b: number) => a + (b - a) * eased;
                this.applyView({
                    center: {
                        longitude: mix(from.center.longitude, center.longitude),
                        latitude: mix(from.center.latitude, center.latitude),
                    },
                    zoom: mix(from.zoom, zoom), bearing: from.bearing + turn * eased, pitch: mix(from.pitch, pitch), projection,
                });
                this.emitCameraEvent('move', 'api');
            }
        } finally {
            if (this._flight === flight) this._flight = null;
        }
    }

    private cancelFlight(): void {
        this._flight?.cancelFrame?.();
        this._flight = null;
    }

    /** Validates a view and finds its camera placement. */
    private resolveView({ center, zoom = 12, bearing = 0, pitch = 0, projection }: SetViewParams) {
        if (projection !== undefined && projection !== 'perspective' && projection !== 'orthographic') {
            throw new Error('Unsupported camera projection.');
        }
        if (!Number.isFinite(bearing) || !Number.isFinite(pitch) || pitch < 0 || pitch >= 90) {
            throw new Error('View bearing must be finite and pitch must be in [0, 90) degrees.');
        }
        return initialTileView(center, zoom, this._workspaceCrs,
            this.canvas.clientHeight, this._camera.getFovyRadians(), 256);
    }

    private applyView(params: SetViewParams): void {
        const view = this.resolveView(params);
        if (!this._layerManager.hasOrigin) {
            const [x, y] = view.point;
            this._layerManager.initializeOrigin({ type: 'FeatureCollection', features: [], bbox: [x, y, x, y] });
        }
        const origin = this._layerManager.origin;
        const target = [view.point[0] - origin[0], view.point[1] - origin[1], 0];
        const bearing = ((params.bearing ?? 0) % 360) * Math.PI / 180;
        const pitch = (params.pitch ?? 0) * Math.PI / 180;
        const back = view.distance * Math.sin(pitch);
        this._camera.resetCamera(
            [Math.sin(bearing) * Math.cos(pitch), Math.cos(bearing) * Math.cos(pitch), Math.sin(pitch)], target,
            [target[0] - back * Math.sin(bearing), target[1] - back * Math.cos(bearing), view.distance * Math.cos(pitch)],
            view.far, view.near);
        if (params.projection !== undefined) this._camera.setProjection(params.projection);
        this.requestRender();
    }

    /** @internal Emits a typed camera lifecycle event (`start` | `move` | `end`). */
    emitCameraEvent(phase: CameraPhase, source: 'pointer' | 'api'): void {
        if (source === 'pointer' || phase === 'end') this.cancelFlight();
        if (!this._camera || !this.events) return;
        const up = this._camera.getUp();
        this.events.emit(MapEvent.CAMERA, {
            eye: this._camera.getEye(),
            lookAt: this._camera.getLookAt(),
            up: [up[0], up[1], up[2]],
            projection: this._camera.getProjection(),
            phase,
            source,
        });
    }

    /** View and projection camera. */
    get camera(): Camera {
        return this._camera;
    }

    /** Instance-specific semantic map style. */
    get style(): MapStyle {
        return this._style;
    }

    /** WebGPU renderer. */
    get renderer(): Renderer {
        return this._renderer;
    }

    /** Ordered layer stack manager. */
    get layerManager(): LayerManager {
        return this._layerManager;
    }

    /** Backing WebGPU canvas element. */
    get canvas(): HTMLCanvasElement {
        return this._canvas;
    }

    /**
     * The longitude and latitude under a canvas position. The view ray intersects terrain
     * when available and otherwise uses the ground plane at elevation zero.
     *
     * @param px - Pixels from the canvas's left edge as displayed (`clientX - rect.left`).
     * @param py - Pixels from the canvas's top edge as displayed (`clientY - rect.top`).
     * @returns `[longitude, latitude]` in degrees, or `null` where the ray misses the ground: above the horizon of a
     *   tilted view, or past the far plane.
     * @example
     * canvas.addEventListener('click', event => {
     *     const rect = canvas.getBoundingClientRect();
     *     console.log(map.screenToLonLat(event.clientX - rect.left, event.clientY - rect.top) ?? 'sky');
     * });
     */
    screenToLonLat(px: number, py: number): [number, number] | null {
        const rect = this._canvas.getBoundingClientRect();
        if (!rect.width || !rect.height) return null;
        const at = this.groundAt(px / rect.width, 1 - py / rect.height);
        return at && localToLonLat(at, this._layerManager.origin, this._workspaceCrs);
    }

    /**
     * @internal The point of the terrain, or of the ground plane, under a point of the canvas, normalized from its bottom
     * left. In workspace units from the map's origin, or `null` where the view ray misses the ground.
     */
    groundAt(x: number, y: number): [number, number] | null {
        if (!this._layerManager.hasOrigin) return null;
        if (this._terrainRenderPath) {
            const { origin, direction, maxDistance } = this._camera.getWorldRay(x, y);
            const hit = this._terrainRenderPath.raycast(origin, direction, maxDistance);
            if (hit) return [hit[0], hit[1]];
        }
        return groundPoint(this._camera, x, y);
    }

    /**
     * The position on the canvas of a longitude and latitude on the terrain surface (when terrain is active)
     * or ground plane (`z = 0`): the inverse of {@link screenToLonLat}. Tools use it to draw geographic
     * points over the map as the view changes.
     *
     * @param longitude - Degrees.
     * @param latitude - Degrees.
     * @returns `[px, py]` in pixels from the canvas's top-left corner as displayed, possibly outside the canvas, or
     *   `null` when the map has no origin, the canvas is empty, the coordinates are out of CRS domain, or the point is behind the camera.
     */
    lonLatToScreen(longitude: number, latitude: number): [number, number] | null {
        if (!this._layerManager.hasOrigin) return null;
        const rect = this._canvas.getBoundingClientRect();
        if (!rect.width || !rect.height) return null;
        let wx: number, wy: number;
        try {
            [wx, wy] = lonLatToCrs(this._workspaceCrs, longitude, latitude);
        } catch {
            return null;
        }
        const [ox, oy] = this._layerManager.origin;
        const x = wx - ox, y = wy - oy;
        const z = this._terrainRenderPath ? this._terrainRenderPath.sampleHeight(x, y) : 0;
        const m = this._camera.getViewProjectionMatrix();   // column-major
        const cx = m[0] * x + m[4] * y + m[8] * z + m[12];
        const cy = m[1] * x + m[5] * y + m[9] * z + m[13];
        const cz = m[2] * x + m[6] * y + m[10] * z + m[14];
        const cw = m[3] * x + m[7] * y + m[11] * z + m[15];
        if (!(cw > 1e-9)) return null;
        if (this._camera.getProjection() === 'orthographic' && (cz < 0 || cz > 1)) return null;
        const screen: [number, number] = [(cx / cw + 1) / 2 * rect.width, (1 - cy / cw) / 2 * rect.height];
        return screen.every(Number.isFinite) ? screen : null;
    }

    /** @internal Only test building occlusion after the pointer hits a projected selection. */
    isGroundOccluded(px: number, py: number): boolean {
        const layers = this._layerManager.layers.filter((layer): layer is Triangles3DLayer =>
            layer instanceof Triangles3DLayer && !layer.layerRenderInfo.isSkip && layer.layerRenderInfo.opacity !== 0);
        if (!layers.length) return false;
        const { width, height } = this._canvas.getBoundingClientRect();
        if (!width || !height) return true;
        const { origin, direction, maxDistance } = this._camera.getWorldRay(px / width, 1 - py / height);
        const terrain = this._terrainRenderPath;
        const ground = terrain?.raycast(origin, direction, maxDistance);
        const distance = ground
            ? Math.hypot(ground[0] - origin[0], ground[1] - origin[1], ground[2] - origin[2])
            : direction[2] < 0 ? -origin[2] / direction[2] : maxDistance;
        const near = this._camera.getProjection() === 'perspective' ? this._camera.getNear() : 0;
        return layers.some(layer => layer.blocksGroundRay(
            origin, direction, near, Math.min(maxDistance, distance), terrain?.sampleHeight.bind(terrain),
        ));
    }

    /** Whether 3D terrain mode is currently active on this map. */
    get hasTerrain(): boolean {
        return Boolean(this._terrainRenderPath);
    }

    /** Map UI controller. */
    get ui(): AutkMapUi {
        return this._ui;
    }

    /** Whether any optional floating map control is enabled; the watermark remains visible. */
    get showUi(): boolean {
        return this._showUi;
    }

    /** Resolved per-element visibility of the map's optional floating UI controls. */
    get uiConfig(): Readonly<Required<MapUiConfig>> {
        return { ...this._uiConfig };
    }

    /**
     * Dynamically updates the visibility of individual floating UI elements.
     *
     * Pass a boolean (`true` = menu + legend, `false` = hide all optional controls)
     * or a partial {@link MapUiConfig} patch to toggle specific elements without affecting others.
     *
     * @example
     * map.updateUi({ selection: true });
     * map.updateUi({ legend: false });
     */
    updateUi(config: boolean | Partial<MapUiConfig>): void {
        if (this._isDestroyed) return;
        if (typeof config === 'boolean') {
            this._uiConfig = resolveMapUiConfig(config);
        } else {
            this._uiConfig = {
                menu: config.menu ?? this._uiConfig.menu,
                legend: config.legend ?? this._uiConfig.legend,
                selection: config.selection ?? this._uiConfig.selection,
                selectionFlow: config.selectionFlow ?? (config.selection !== undefined ? config.selection : this._uiConfig.selectionFlow),
            };
        }
        this._showUi = this._uiConfig.menu || this._uiConfig.legend || this._uiConfig.selection || this._uiConfig.selectionFlow;
        if (this._isInitialized) {
            if (this._uiConfig.selection || this._uiConfig.selectionFlow) {
                this.ensureSelectionOverlay();
            }
            this._ui.applyConfig(this._uiConfig);
        }
    }

    /** All named selection groups currently managed by the map. */
    get namedSelections(): readonly NamedSelection[] {
        return this._namedSelections;
    }

    /** Active named selection edited by the native selection UI, or `null` when none is selected. */
    get activeNamedSelection(): NamedSelection | null {
        return this._activeNamedSelection;
    }

    /** Currently active tool of the native selection editor (`'none'` = normal map pan/zoom). */
    get selectionTool(): SelectionTool {
        return this._selectionTool;
    }

    /** Submit a draft polygon with three or more vertices through the native drawing handler. */
    finishSelectionPolygon(): boolean {
        return !this._isDestroyed && (this._selectionOverlay?.finishPolygon() ?? false);
    }

    /** Drop only the uncommitted shape, retaining the active tool. */
    cancelSelectionDrawing(): boolean {
        return !this._isDestroyed && (this._selectionOverlay?.cancelDrawing() ?? false);
    }

    /** Sets the active tool of the native selection editor. */
    setSelectionTool(tool: SelectionTool): void {
        if (this._isDestroyed) return;
        if (tool !== this._selectionTool) this._mouseEvents?.cancelGesture();
        this._selectionTool = tool;
        if (this._isInitialized && tool !== 'none') {
            this.ensureSelectionOverlay();
        }
        this._selectionOverlay?.setTool(tool);
        this._ui.refreshSelectionUi();
    }

    private static readonly SELECTION_PALETTE = [
        '#126a82', '#ad501f', '#6d28d9', '#15803d', '#be123c', '#b45309',
    ] as const;

    private allocateSelectionIdentity(name?: string, color?: string): { name: string; color: string } {
        const existingNames = new Set(this._namedSelections.map((s) => s.name));
        let resolvedName = name;
        if (!resolvedName) {
            let idx = 0;
            do {
                const suffix = idx < 26 ? String.fromCharCode(65 + idx) : String(idx + 1);
                resolvedName = `Selection ${suffix}`;
                idx++;
            } while (existingNames.has(resolvedName));
        }
        const palette = AutkMap.SELECTION_PALETTE;
        const resolvedColor = color ?? this._selectionColor ?? palette[this._nextSelectionIndex++ % palette.length];
        return { name: resolvedName, color: resolvedColor };
    }

    /**
     * Creates a new named selection with an automatic label and configured or palette color,
     * registers it on the map, and makes it the active selection.
     */
    createNamedSelection(name?: string, color?: string): NamedSelection {
        const identity = this.allocateSelectionIdentity(name, color);
        return this.addNamedSelection(new NamedSelection(identity.name, identity.color), true);
    }

    /**
     * Registers an existing `NamedSelection` on the map so its regions and flow arrows
     * render natively and stay synchronized with the selection editor UI.
     */
    addNamedSelection(selection: NamedSelection, activate = true): NamedSelection {
        if (this._isDestroyed) return selection;
        const alreadyRegistered = this._namedSelections.includes(selection);
        if (!alreadyRegistered) {
            this._namedSelections.push(selection);
            const onChange = (changed: NamedSelection) => {
                this.invalidateSelectionLayers();
                this._ui.refreshSelectionUi();
                this._selectionOverlay?.scheduleRender();
                this.emitNamedSelection(changed);
            };
            selection.events.on(SelectionEvent.CHANGE, onChange);
            this._namedSelectionUnsubs.set(selection, () => {
                selection.events.off(SelectionEvent.CHANGE, onChange);
            });
        }
        if (activate || this._activeNamedSelection === null) {
            this._activeNamedSelection = selection;
        }
        if (this._isInitialized) {
            this.ensureSelectionOverlay();
        }
        this.invalidateSelectionLayers();
        this._ui.refreshSelectionUi();
        this._selectionOverlay?.scheduleRender();
        this.emitNamedSelection(selection);
        return selection;
    }

    /** Switches the active named selection (registering it first if needed). */
    setActiveNamedSelection(selection: NamedSelection | null): void {
        if (this._isDestroyed) return;
        if (selection !== null && !this._namedSelections.includes(selection)) {
            this.addNamedSelection(selection, true);
            return;
        }
        if (this._activeNamedSelection === selection) return;
        this._activeNamedSelection = selection;
        this._ui.refreshSelectionUi();
        this._selectionOverlay?.scheduleRender();
        this.emitNamedSelection(null);
    }

    /** Removes a named selection group from the map and switches active selection if needed. */
    removeNamedSelection(selection: NamedSelection): boolean {
        const index = this._namedSelections.indexOf(selection);
        if (index < 0) return false;
        this._namedSelections.splice(index, 1);
        this._namedSelectionUnsubs.get(selection)?.();
        this._namedSelectionUnsubs.delete(selection);
        if (this._activeNamedSelection === selection) {
            this._activeNamedSelection = this._namedSelections[Math.max(0, index - 1)] ?? this._namedSelections[0] ?? null;
        }
        this.invalidateSelectionLayers();
        this._ui.refreshSelectionUi();
        this._selectionOverlay?.scheduleRender();
        this.emitNamedSelection(selection);
        return true;
    }

    /** Undo a named selection edit and remove any flows that referenced a removed region. */
    undoNamedSelection(selection: NamedSelection | null = this._activeNamedSelection): boolean {
        if (!selection || !this._namedSelections.includes(selection)) return false;
        const previousRegions = selection.places.filter(place => place.kind === 'region');
        if (!selection.undo()) return false;
        const removed = previousRegions.filter(place => !selection.hasPlace(place));
        if (removed.length) {
            for (const other of [...this._namedSelections]) {
                if (other === selection) continue;
                const flows = other.flows.filter(flow => removed.some(
                    place => samePlace(flow.from, place) || samePlace(flow.to, place),
                ));
                for (const flow of flows) other.removeFlow(flow);
                if (flows.length && other.isEmpty) this.removeNamedSelection(other);
            }
        }
        if (selection.isEmpty) this.removeNamedSelection(selection);
        if (!this._namedSelections.some(candidate => !candidate.isEmpty) &&
            (this._selectionTool === 'move' || this._selectionTool === 'delete')) {
            this.setSelectionTool('none');
        }
        return true;
    }

    private emitNamedSelection(changed: NamedSelection | null): void {
        this._mapEvents.emit(MapEvent.NAMED_SELECTION, {
            active: this._activeNamedSelection,
            selections: this._namedSelections,
            changed,
        });
    }

    private pickVersion = 0;

    /** Named lenses, ordered from back to front for editing. */
    get lenses(): MapLens['controls'] { return this.lensTool.controls; }

    /** @internal Keep pending reads and the building occlusion cache consistent. */
    lensChanged(id: string): void {
        this.pickVersion++;
        for (const layer of this.layerManager.layers) if (layer.lensId === id) layer.lensChanged();
        this._picking?.invalidatePickCache();
        if (this.hovered?.layer.lensId === id) this.resetHover();
    }

    /** Where the lens is, as `[minX, minY, maxX, maxY]` in the workspace CRS, or `null` when the map has none. */
    get lens(): MapBounds | null {
        return this.lensTool.bounds;
    }

    /**
     * Puts a lens on the map: a rectangle on the ground that shows other layers than the map around it.
     *
     * The layers whose render state has `isLens` are drawn inside the lens alone, over the layers below them. Without a
     * lens they are not drawn. People drag the lens by its inside, and resize it by a side or a corner. Moving it draws
     * the map again without rebuilding its geometry. Several maps share a lens through `MapEvent.LENS`.
     *
     * @param bounds Rectangle `[minX, minY, maxX, maxY]` in the workspace CRS, as for {@link fitBounds}, or `null` to take
     * the lens away.
     * @throws If the rectangle is empty or lies outside the workspace CRS.
     * @example
     * map.loadCollection('humidity', { collection, type: 'raster', property: 'humidity' });
     * map.updateRenderInfo('humidity', { isLens: true });
     * map.setLens(reprojectBounds([-42.74, -22.45, -42.35, -22.2], 'EPSG:4326', map.workspaceCrs));
     */
    setLens(bounds: MapBounds | null): void {
        if (!this._isDestroyed) this.lensTool.set(bounds);
    }

    /** @internal What a drawing tool shows. The map asks for it at every frame, until it is `null`. */
    setDrawnShapes(tool: object, shapes: (() => readonly DrawnShape[]) | null): void {
        this._drawnShapes.set(tool, shapes);
        this.requestRender();
    }

    private invalidateSelectionLayers(): void {
        this._selectionLayersDirty = true;
        this.requestRender();
    }

    private destroySelectionLayers(): void {
        for (const layer of this._selectionLayers) {
            layer.destroy();
        }
        this._selectionLayers = [];
        this._selectionOutlines = [];
        this._selectionArrows = [];
    }

    /** Points of a selection in workspace units, moved by a drag in progress, or `null` outside the workspace CRS. */
    private projectSelection(points: readonly LonLat[], [dLon, dLat]: LonLat): [number, number][] | null {
        try {
            const projected = points.map(([lon, lat]) => lonLatToCrs(this._workspaceCrs, lon + dLon, lat + dLat));
            return projected.every(point => point.every(Number.isFinite)) ? projected : null;
        } catch {
            return null;
        }
    }

    /** Lines in workspace units as the data of a line layer, or `null` when none of them has a length. */
    private selectionLines(coordinates: [number, number][][]): LayerData | null {
        const lines = PolylineBuilder.build({
            type: 'FeatureCollection',
            features: [{ type: 'Feature', properties: {}, geometry: { type: 'MultiLineString', coordinates } }],
        }, this._layerManager.origin, 'polylines', 'polylines', true);
        if (lines.geometry.length === 0 || lines.components.length === 0) return null;
        return {
            packed: true,
            geometry: lines.geometry,
            components: lines.components,
            polylineAttributes: lines.attributes,
            thematic: lines.components.map(() => ({ value: 0, valid: 1 })),
        };
    }

    private addSelectionLines(id: string, data: LayerData, color: ReturnType<typeof parseCssColorToRgb>, opacity: number, width: number): PolylineLayer {
        const layer = new PolylineLayer({ id, typeLayer: 'polylines' }, {
            color,
            opacity: opacity * color.alpha,
            polylinesWidth: width,
            colormap: { config: this.defaultColorMap() },
            isColorMap: false,
            isClick: false,
            isSkip: false,
        }, data);
        layer.createPipeline(this._renderer);
        this._selectionLayers.push(layer);
        return layer;
    }

    /** Shafts and heads of the arrows between these ends, where a CSS pixel covers `unitsPerPx`. */
    private selectionArrowLines(ends: readonly [from: [number, number], to: [number, number]][], unitsPerPx: number): LayerData | null {
        return this.selectionLines(ends.flatMap(([from, to]) => arrowPaths(from, to, unitsPerPx)));
    }

    /** Adds the flow arrows, over every region. */
    private addSelectionArrows(unitsPerPx: number): void {
        const colors = new Map<string, [from: [number, number], to: [number, number]][]>();
        for (const selection of this._namedSelections) {
            for (const flow of selection.flows) {
                const visual = this._selectionOverlay?.getFlowVisualState(selection, flow);
                const from = this.projectSelection([flow.a], visual?.fromDelta ?? [0, 0])?.[0];
                const to = this.projectSelection([flow.b], visual?.toDelta ?? [0, 0])?.[0];
                if (!from || !to) continue;
                const color = visual?.isHoveredDelete ? '#dc2626' : selection.color || '#0f172a';
                const ends = colors.get(color) ?? [];
                ends.push([from, to]);
                colors.set(color, ends);
            }
        }
        for (const [color, ends] of colors) {
            const data = this.selectionArrowLines(ends, unitsPerPx);
            if (!data) continue;
            const rgb = parseCssColorToRgb(resolveDrawingColor(color, this._canvas.parentElement));
            const layer = this.addSelectionLines(`__autk_selection_arrows_${this._selectionArrows.length}`, data, rgb,
                ARROW_STYLE.opacity, ARROW_STYLE.widthPx * unitsPerPx);
            this._selectionArrows.push({ layer, ends, unitsPerPx });
        }
    }

    /** Arrows lie on the ground, so each zoom gives them the length and width there that keep their size in pixels. */
    private sizeSelectionArrows(unitsPerPx: number): void {
        for (const arrows of this._selectionArrows) {
            if (Math.abs(arrows.unitsPerPx - unitsPerPx) <= 1e-3 * unitsPerPx) continue;
            const data = this.selectionArrowLines(arrows.ends, unitsPerPx);
            const points = data?.geometry.reduce((sum, { position }) => sum + position.length, 0);
            if (!data || points !== arrows.layer.position.length) {
                // The layer's buffers hold as many points as it was made with, so other points need another layer.
                this.invalidateSelectionLayers();
                return;
            }
            arrows.unitsPerPx = unitsPerPx;
            arrows.layer.loadLayerData(data);
            arrows.layer.makeLayerDataDirty();
            arrows.layer.updateLayerRenderInfo({ polylinesWidth: ARROW_STYLE.widthPx * unitsPerPx });
        }
    }

    /**
     * Regions and flow arrows as layers on the ground.
     *
     * @param outlineWidthWorld Width of a region's outline in workspace units.
     * @param unitsPerPx Workspace units that a CSS pixel covers at the center of the view.
     */
    private getSelectionOverlayLayers(outlineWidthWorld: number, unitsPerPx: number): readonly Layer[] {
        if (this._selectionLayersDirty) {
            this.destroySelectionLayers();
            if (!this._isInitialized || !this._renderer.device || !this._layerManager.hasOrigin) {
                return this._selectionLayers;
            }
            this._selectionLayersDirty = false;
            const origin = this._layerManager.origin;
            let regionIndex = 0;

            for (const selection of this._namedSelections) {
                for (const place of selection.places) {
                    if (place.kind !== 'region') continue;
                    const visual = this._selectionOverlay?.getRegionVisualState(selection, place.ring) ?? {
                        delta: [0, 0] as LonLat,
                        isDragged: false,
                        isHoveredDelete: false,
                    };
                    const projected = this.projectSelection(place.ring, visual.delta);
                    if (!projected || projected.length < 4) continue;

                    const color = visual.isHoveredDelete ? '#dc2626' : (selection.color || '#126a82');
                    const colorRgb = parseCssColorToRgb(resolveDrawingColor(color, this._canvas.parentElement));
                    const fillOpacity = visual.isHoveredDelete || visual.isDragged ? 0.34 : 0.24;
                    const polygonGeoJson: FeatureCollection = {
                        type: 'FeatureCollection',
                        features: [{
                            type: 'Feature',
                            properties: {},
                            geometry: { type: 'Polygon', coordinates: [projected] },
                        }],
                    };
                    const mesh = TriangulatorPolygons.buildMesh(polygonGeoJson, origin, 'polygons', true);
                    if (mesh[0].length > 0 && mesh[1].length > 0) {
                        const fillLayer = new Triangles2DLayer(
                            { id: `__autk_selection_fill_${regionIndex}`, typeLayer: 'polygons' },
                            {
                                color: colorRgb,
                                opacity: fillOpacity * colorRgb.alpha,
                                showBorders: false,
                                colormap: { config: this.defaultColorMap() },
                                isColorMap: false,
                                isClick: false,
                                isSkip: false,
                            },
                            {
                                packed: true,
                                geometry: mesh[0],
                                components: mesh[1],
                                border: [],
                                borderComponents: [],
                                thematic: mesh[1].map(() => ({ value: 0, valid: 1 })),
                            },
                        );
                        fillLayer.createPipeline(this._renderer);
                        this._selectionLayers.push(fillLayer);
                    }

                    const outline = this.selectionLines([projected]);
                    if (outline) {
                        this._selectionOutlines.push(this.addSelectionLines(
                            `__autk_selection_outline_${regionIndex}`, outline, colorRgb, 0.95, outlineWidthWorld,
                        ));
                    }
                    regionIndex++;
                }
            }
            this.addSelectionArrows(unitsPerPx);
        }

        this.sizeSelectionArrows(unitsPerPx);
        for (const layer of this._selectionOutlines) {
            const prev = layer.layerRenderInfo.polylinesWidth ?? 0;
            if (Math.abs(prev - outlineWidthWorld) > 1e-3) {
                layer.updateLayerRenderInfo({ polylinesWidth: outlineWidthWorld });
            }
        }
        return this._selectionLayers;
    }

    /** @internal Captures a deletion candidate until navigation confirms a tap. */
    prepareSelectionDelete(event: PointerEvent): ((release: PointerEvent) => void) | undefined {
        return this._selectionOverlay?.prepareDelete(event);
    }

    /** @internal Forwards canvas pointerdown from `MouseEvents` to the selection editor before camera pan. */
    handleSelectionPointerDown(event: PointerEvent): boolean {
        return this._selectionOverlay?.handlePointerDown(event) ?? false;
    }

    /** @internal Forwards document pointermove from `MouseEvents` to the selection editor. */
    handleSelectionPointerMove(event: PointerEvent): boolean {
        return this._selectionOverlay?.handlePointerMove(event) ?? false;
    }

    /** @internal Forwards document pointerup from `MouseEvents` to the selection editor. */
    handleSelectionPointerUp(event: PointerEvent): boolean {
        return this._selectionOverlay?.handlePointerUp(event) ?? false;
    }

    /** @internal Forwards document pointercancel from `MouseEvents` to the selection editor. */
    handleSelectionPointerCancel(event: PointerEvent): boolean {
        return this._selectionOverlay?.handlePointerCancel(event) ?? false;
    }

    private ensureSelectionOverlay(): void {
        if (this._selectionOverlay || this._isDestroyed) return;
        if (!this._canvas.parentElement) return;
        if (typeof document === 'undefined' || typeof document.createElement !== 'function') return;
        this._selectionOverlay = new SelectionOverlay(this, this._canvas.parentElement, {
            ...this._selectionDrawing,
            onStatus: (message) => this._ui.setSelectionStatus(message),
            onToolChange: (tool) => {
                if (tool !== this._selectionTool) this._mouseEvents?.cancelGesture();
                this._selectionTool = tool;
                this._ui.refreshSelectionUi();
            },
            onVisualChange: () => {
                this.invalidateSelectionLayers();
            },
            previewColor: () => {
                const palette = AutkMap.SELECTION_PALETTE;
                return this._selectionColor ?? palette[this._nextSelectionIndex % palette.length];
            },
            createPopulatedSelection: (populate) => {
                const identity = this.allocateSelectionIdentity();
                const selection = new NamedSelection(identity.name, identity.color);
                populate(selection);
                return this.addNamedSelection(selection, true);
            },
        });
        if (this._selectionTool !== 'none') {
            this._selectionOverlay.setTool(this._selectionTool);
        }
    }

    /** Public typed map-event bus (e.g., picking). */
    get events(): EventEmitter<MapEventRecord> {
        return this._mapEvents;
    }

    /** Currently active pick-enabled layer, if any. */
    get activeClickLayer(): Layer | null {
        return this._layerManager.layers.find((layer) => layer.layerRenderInfo.isClick) ?? null;
    }

    /**
     * Initializes renderer resources, event bindings, and UI.
     *
     * @returns Promise that resolves when renderer initialization completes.
     * @throws If WebGPU is not available or device acquisition fails.
     * @example
     * await map.init();
     */
    async init() {
        if (this._isDestroyed) {
            return;
        }

        await this._renderer.init();
        if (this._isDestroyed) {
            this._renderer.destroy();
            return;
        }

        this._keyEvents.bindEvents();
        this._mouseEvents.bindEvents();

        this._resizeEvents.bindEvents();
        this._resizeEvents.resize();

        this.render();

        this._isInitialized = true;
        if (this._uiConfig.selection || this._uiConfig.selectionFlow || this._namedSelections.length > 0 || this._selectionTool !== 'none') {
            this.ensureSelectionOverlay();
        }
        if (this._namedSelections.length > 0) {
            this.invalidateSelectionLayers();
        }
        this._ui.applyConfig(this._uiConfig);
        this._ui.buildBranding();
    }

    /**
     * Warns when the collection that set the map origin looks like longitude/latitude degrees on a metric workspace.
     *
     * Such a collection is drawn a few meters wide at the origin, so the map looks blank. The check is a heuristic
     * (every coordinate within ±180 by ±90 on EPSG:3395 or EPSG:3857), so it only warns.
     *
     * @param id Layer being loaded, named in the warning.
     */
    private warnIfLonLat(id: string): void {
        if (this._workspaceCrs !== 'EPSG:3395' && this._workspaceCrs !== 'EPSG:3857') return;
        const bounds = this.layerManager.bounds;
        if (!bounds) return;
        const [minX, minY, maxX, maxY] = bounds;
        if (minX === maxX && minY === maxY) return;
        if (minX < -180 || maxX > 180 || minY < -90 || maxY > 90) return;
        console.warn(`Layer "${id}": the coordinates look like longitude/latitude degrees, but the map workspace is ${this._workspaceCrs} (meters). Pass sourceCrs: 'EPSG:4326' to loadCollection() to reproject them.`);
    }

    /**
     * Loads a GeoJSON feature collection as a map layer.
     *
     * When `type` is omitted the layer type is inferred from all non-null
     * geometries in the collection. Implicit inference only works for
     * collections that resolve to a single geometry family
     * (Point → 'points', LineString → 'polylines', Polygon → 'polygons').
     * Mixed-geometry collections must pass an explicit `type`.
     *
     * Supported layer types: 'surface', 'water', 'parks', 'roads', 'buildings',
     * 'points', 'polylines', 'polygons', 'raster'.
     *
     * @param id Unique layer identifier.
     * @param params Load parameters.
     * @param params.collection Source GeoJSON feature collection.
     * @param params.type Optional layer type override.
     * @param params.loadConfig Optional geometry-building configuration applied while loading.
     * @param params.property Optional value extractor applied immediately as the initial thematic mapping.
     * @param params.sourceCrs Input vector CRS; omitted means coordinates already use the workspace CRS.
     * @throws If the layer type cannot be inferred or is invalid, the layer id already exists, reprojection or coordinates are invalid, geometry construction fails, or initial thematic/raster loading fails.
     */
    loadCollection(id: string, { collection, sourceCrs, type = null, property, loadConfig }: LoadCollectionParams): void {
        const sType = type === 'tiles' || type === 'raster' ? type : resolveRenderLayerType(collection, id, 'map', type);
        if (sType === 'raster' && typeof property !== 'string' && !isRgbBands(property)) {
            throw new Error(`Layer "${id}": a band path string, or three band paths for RGB, is required for raster layers.`);
        }
        if (sType === 'tiles') {
            throw new Error(`Layer "${id}": tile layers are loaded with loadTiles(), not loadCollection().`);
        }
        if (sourceCrs !== undefined && sourceCrs !== this._workspaceCrs) {
            if (sType === 'raster') {
                throw new Error('Raster collections must already use the workspace CRS; reproject rasters with AutkDb.');
            }
            // Identify the shared source before the nonmutating projection creates new features.
            collection = reprojectFeatureCollection(ensureAutkIds(collection), sourceCrs, this._workspaceCrs);
        }
        const initializedOrigin = !this.layerManager.hasOrigin;
        if (initializedOrigin) {
            this.layerManager.initializeOrigin(collection);
            if (sourceCrs === undefined) this.warnIfLonLat(id);
        }

        try {
            switch (sType) {
                case 'surface':
                case 'water':
                case 'parks':
                case 'polygons':
                    this.createPolygonsLayer(id, collection as FeatureCollection, sType, typeof property === 'string' ? property : undefined);
                    break;

                case 'roads':
                case 'polylines': {
                    this.createPolylinesLayer(
                        id,
                        collection as FeatureCollection,
                        sType,
                        typeof property === 'string' ? property : undefined,
                    );
                    break;
                }
                case 'points':
                    this.createPointsLayer(id, collection as FeatureCollection, sType, typeof property === 'string' ? property : undefined);
                    break;

                case 'buildings':
                    this.createBuildingsLayer(
                        id,
                        collection as FeatureCollection,
                        typeof property === 'string' ? property : undefined,
                        loadConfig?.buildingsZeroHeight,
                    );
                    break;

                case 'raster':
                    this.createRasterLayer(id, collection, property!, loadConfig?.rgbRange);
                    break;
            }
        } catch (error) {
            if (initializedOrigin && this.layerManager.layers.length === 0) {
                this.layerManager.resetOrigin();
            }
            throw error;
        }

        if (sType !== 'raster') {
            // All vector builders validate the entire input, including skipped geometries.
            const ids = (collection as IdentifiedCollection).features.map(feature => feature.autkId);
            const layer = this._layerManager.searchByLayerId?.(id);
            if (layer) (this._layerFeatures ??= new WeakMap()).set(layer, { ids });
        }
        this._ui.refreshLayerList();
    }

    /**
     * Loads a prebuilt 3D triangle mesh directly into the map.
     *
     * Mesh coordinates must already be expressed in the map's local coordinate
     * space, relative to the current shared origin.
     *
     * @param id Layer identifier.
     * @param params Mesh loading parameters.
     * @param params.geometry Prebuilt mesh geometry chunks.
     * @param params.components Per-feature mesh component metadata.
     * @param params.thematic Optional precomputed thematic values.
     * @param params.type Optional layer type override for the mesh.
     * @returns Nothing. The mesh layer is created and registered with the map.
     * @throws If the map origin has not been initialized.
     */
    loadMesh(id: string, { geometry, components, thematic, type = 'buildings' }: LoadMeshParams): void {
        if (!this.layerManager.hasOrigin) {
            throw new Error(`Layer '${id}': map origin must be initialized before loading a mesh.`);
        }

        const ids = new Set<AutkId>();
        for (const component of components) {
            if (component.autkId === undefined) continue;
            if (!isAutkId(component.autkId)) throw new Error('Invalid mesh autkId.');
            ids.add(component.autkId);
        }
        if (ids.size && components.some(c => c.autkId === undefined)) {
            throw new Error('Supply autkId for every mesh component or omit it for all components.');
        }
        const layerInfo: LayerInfo = {
            id,
            typeLayer: type,
        };
        const layerRenderInfo: LayerRenderInfo = {
            opacity: 1.0,
            colormap: { config: this.defaultColorMap() },
            isColorMap: false,
            isClick: false,
            isSkip: false,
        };
        const layerData: LayerData = {
            geometry,
            components,
            thematic: thematic ?? components.map(() => ({ value: 0, valid: 1 })),
        };

        this.createLayer(layerInfo, layerRenderInfo, layerData);
        if (ids.size) {
            const layer = this._layerManager.searchByLayerId(id);
            if (layer) (this._layerFeatures ??= new WeakMap()).set(layer, { ids: [...ids] });
        }
        this._ui.refreshLayerList();
    }

    /**
     * Loads imagery or numeric bands as the camera moves. For numeric sources,
     * supply a color style or call updateColorMap with an explicit domain.
     *
     * Tiles use the Web Mercator grid. By default, they draw below every other layer,
     * so load vector layers normally and the basemap shows underneath; a
     * `surface` layer would cover it. Drawing needs the map origin, which the
     * first loaded data layer defines, or `setView()` can establish it for a
     * tile-only map. The source attribution is shown on the map.
     *
     * Opacity and visibility change through {@link AutkMap.updateRenderInfo}.
     *
     * On a flat map the tiles can be selected like the features of other layers: turn on `isClick` or `isHover`
     * with {@link AutkMap.updateRenderInfo}, or in the map's menu. A pick selects every tile of `pickZoom` inside the
     * tile under the pointer, and drops them when they are all selected.
     *
     * @param id Unique layer identifier.
     * @param params Tile source and options.
     * @throws If the map origin is not initialized, the layer id already exists, the tile source/options are invalid, or GPU pipeline setup fails.
     * @example
     * map.setView({ center: { latitude: 40.7831, longitude: -73.9712 }, zoom: 12 });
     * map.loadTiles('imagery', { source: TILE_SOURCES.esriWorldImagery });
     * @example
     * map.loadTiles('imagery', { source: TILE_SOURCES.esriWorldImagery, pickZoom: 17 });
     * map.updateRenderInfo('imagery', { isClick: true });
     * map.events.on(MapEvent.CLICK, ({ kind, layerId, selection }) => {
     *     if (kind === 'tile' && layerId === 'imagery') console.log(selection.size);
     * });
     */
    loadTiles(id: string, { source, colorStyle, opacity = 1, maxCachedTiles, maxCacheBytes, zoomBias, maxTiles, pickZoom }: LoadTilesParams): void {
        const layerInfo: LayerInfo = {
            id,
            typeLayer: 'tiles',
        };
        const layerRenderInfo: LayerRenderInfo = {
            opacity,
            colormap: { config: this.defaultColorMap() },
            isColorMap: false,
            isClick: false,
            isSkip: false,
        };

        let layer: TileLayer | null = null;
        try {
            const crs = this._workspaceCrs;
            if (!this._layerManager.hasOrigin) {
                throw new Error(`Layer "${id}": set the view before loading tiles on an empty map.`);
            }
            layer = this._layerManager.addTileLayer(layerInfo, layerRenderInfo, { source, colorStyle, crs, maxCachedTiles, maxCacheBytes, zoomBias, maxTiles, pickZoom });
            if (!layer) {
                throw new Error(`Layer "${id}" already exists.`);
            }
            layer.createPipeline(this._renderer);
            layer.setOnTerrain(this._terrainRenderPath !== null);
            layer.setChangeListener(() => this.requestRender());
        } catch (error) {
            if (layer) this._layerManager.removeLayerById(id);
            throw error;
        }

        this._ui.refreshLayerList();
        this.refreshAttribution();
        this.requestRender();
    }

    /**
     * Changes the band or colors of a numeric tile layer with explicit color stops.
     * Loaded tiles are recolored on the GPU; none are requested again.
     *
     * @param id Tile layer identifier.
     * @param style New color style.
     * @throws If there is no tile layer of bands with that id, or the style is invalid.
     */
    setRasterColorStyle(id: string, style: RasterColorStyle): void {
        const layer = this._layerManager.searchByLayerId(id);
        if (!(layer instanceof TileLayer)) throw new Error(`Layer "${id}" is not a tile layer.`);
        const hadLegend = layer.supportsColorMap;
        layer.setColorStyle(style);
        if (hadLegend) {
            this._ui.refreshLegend(layer);
            this._ui.refreshLayerList();
        }
    }

    /** Select a zero-based band in the source's output order, keeping the current tile colors. */
    updateRasterBand(id: string, { band }: { band: number }): void {
        const layer = this._layerManager.searchByLayerId(id);
        if (!(layer instanceof TileLayer)) throw new Error(`Layer "${id}" is not a tile layer.`);
        layer.setBand(band);
    }

    /**
     * Statistics of a tile layer: what the last selection holds, how many
     * tiles are ready, drawn from an ancestor or missing, the request queue, the
     * texture cache and cumulative counters.
     *
     * Reading it is cheap and never triggers rendering, so a page can poll it on
     * a timer without keeping the map busy.
     *
     * @param id Tile layer identifier.
     * @returns The statistics, or `null` if there is no tile layer with that id.
     * @example
     * const stats = map.getTileStats('imagery');
     * if (stats?.idle) console.log('all tiles loaded');
     */
    getTileStats(id: string): TileLayerStats | null {
        const layer = this._layerManager.searchByLayerId(id);
        return layer instanceof TileLayer ? layer.stats : null;
    }

    /**
     * CPU time and rate of the frames this map has rendered.
     *
     * Time is measured on the CPU around preparing and submitting a frame, not
     * on the GPU, so it can look healthy while the GPU is the bottleneck. In
     * on-demand mode `framesPerSecond` is 0 while the map is idle, and
     * `frameCount` stops increasing. Reading it never triggers rendering.
     *
     * @returns A snapshot of the frame statistics.
     */
    get renderStats(): FrameStatsSnapshot {
        return this._frameStats.snapshot(performance.now());
    }

    /**
     * Updates the thematic (color-mapped) values of a layer from a feature collection.
     *
     * Normalization to `[0, 1]` (required by the GPU shader) and legend label
     * generation are delegated to `ColorMap` based on the active layer
     * `colorMap` configuration.
     *
     * Match values to vector components by session ID, even when row order
     * or GeoJSON IDs change. Every input feature must carry its autkId.
     *
     * @param id Layer identifier.
     * @param params Update parameters.
     * @param params.collection Source feature collection.
     * @param params.property Dot-path accessor resolved from each feature.
     * @throws If the layer does not exist, does not support thematic updates, the collection is empty, feature ids are duplicated, or thematic values cannot be matched to layer components.
     */
    updateThematic(id: string, params: UpdateThematicParams): void {
        this.applyThematic(id, params, false);
    }

    private applyThematic(id: string, { collection, property }: UpdateThematicParams, initial: boolean): void {
        const layer = this._layerManager.searchByLayerId(id) as VectorLayer | SpriteLayer | null;

        if (!layer) {
            throw new Error(`Layer "${id}" not found.`);
        }
        if (layer.layerInfo.typeLayer === 'raster' || layer.layerInfo.typeLayer === 'tiles') {
            throw new Error(`Layer "${id}": thematic updates are not supported for ${layer.layerInfo.typeLayer} layers.`);
        }

        const features = collection.features;
        if (features.length === 0) {
            throw new Error(`Layer "${id}": cannot update thematic values from an empty collection.`);
        }

        const components = layer.components;
        if (components.length === 0) { return; }

        if (!initial) {
            if (features.some(feature => !Object.prototype.hasOwnProperty.call(feature, 'autkId'))) {
                throw new Error(`Layer '${id}': thematic autkId must be supplied for every row.`);
            }
            validateSuppliedAutkIds(collection);
        }
        const identified = features as (typeof features[number] & { autkId: AutkId })[];
        const ids = new Set(identified.map(feature => feature.autkId));
        for (const component of components) {
            if (component.autkId === undefined || !ids.has(component.autkId)) {
                throw new Error(`Layer '${id}': missing thematic value for autkId ${component.autkId}.`);
            }
        }

        const propertyResolver = (item: unknown) => valueAtPath(item, property);
        const values = features.map(propertyResolver);
        const sample = values
            .find(v => v !== undefined && v !== null);

        if (sample === undefined || sample === null) {
            console.warn(`Thematic property not found on layer '${id}': ${property}`);
            this.updateRenderInfo(id, { renderInfo: { isColorMap: false } });
            return;
        }

        const config = layer.layerRenderInfo.colormap.config;
        const dataType = config.type === 'categorical' && typeof sample === 'string'
            ? 'string' : isNumericLike(sample) ? 'number' : typeof sample;
        if (dataType !== 'number' && dataType !== 'string') {
            console.warn(`Unsupported thematic property type on layer '${id}': ${dataType}`);
            this.updateRenderInfo(id, { renderInfo: { isColorMap: false } });
            return;
        }

        let resolvedDomain: ResolvedDomain = [];

        const colorMap = layer.layerRenderInfo.colormap.config;
        const thematicById = new Map<AutkId, LayerThematic>();
        const storeThematicValue = (row: number, value: number, valid: number): void => {
            thematicById.set(identified[row].autkId, { value, valid });
        };

        if (dataType === 'number') {
            const rawValues = values.map(resolved => {
                if (colorMap.type && (resolved === undefined || resolved === null)) return undefined;
                const numeric = Number(resolved);
                return Number.isFinite(numeric) ? numeric : undefined;
            });
            const validValues = rawValues.filter((value): value is number => value !== undefined);

            if (validValues.length === 0) {
                console.warn(`No valid numeric thematic values found on layer '${id}': ${property}`);
                this.updateRenderInfo(id, { renderInfo: { isColorMap: false } });
                return;
            }

            resolvedDomain = ColorMap.resolveDomainFromData(validValues, colorMap);
            // A categorical color map gives numbers a domain of labels, and the
            // shader reads a feature's category index in it, as the string branch
            // stores: the number itself would pick another category's color.
            const categories = typeof resolvedDomain[0] === 'string' ? resolvedDomain as string[] : null;
            for (let featureIndex = 0; featureIndex < rawValues.length; featureIndex++) {
                const rawValue = rawValues[featureIndex];
                const categoryIndex = categories && rawValue !== undefined ? categories.indexOf(String(rawValue)) : -1;
                if (categories) {
                    storeThematicValue(featureIndex, Math.max(categoryIndex, 0), categoryIndex >= 0 ? 1 : 0);
                } else {
                    storeThematicValue(featureIndex, rawValue ?? 0, rawValue === undefined ? 0 : 1);
                }
            }
        }
        else if (dataType === 'string') {
            const rawValues = values.map(resolved => {
                return resolved === undefined || resolved === null ? undefined : String(resolved);
            });
            const validValues = rawValues.filter((value): value is string => value !== undefined);

            if (validValues.length === 0) {
                console.warn(`No valid categorical thematic values found on layer '${id}': ${property}`);
                this.updateRenderInfo(id, { renderInfo: { isColorMap: false } });
                return;
            }

            const categoricalDomain = ColorMap.resolveDomainFromData(validValues, colorMap) as string[];
            resolvedDomain = categoricalDomain;
            for (let featureIndex = 0; featureIndex < rawValues.length; featureIndex++) {
                const rawValue = rawValues[featureIndex];
                const categoryIndex = rawValue === undefined ? 0 : categoricalDomain.indexOf(rawValue);
                const isValid = rawValue !== undefined && categoryIndex >= 0 ? 1 : 0;
                storeThematicValue(featureIndex, categoryIndex >= 0 ? categoryIndex : 0, isValid);
            }
        }

        this.warnIfPaletteShort(id, resolvedDomain, colorMap);

        const thematicData = components.map(component => thematicById.get(component.autkId!)!);
        if (!layer.loadThematic(thematicData)) {
            throw new Error(`Layer '${id}': failed to load thematic data.`);
        }
        const previous = this.activeColorAttribute(layer);
        (this._thematicSources ??= new WeakMap()).set(layer, { collection, property });

        layer.updateLayerRenderInfo({
            colormap: {
                ...layer.layerRenderInfo.colormap,
                computedDomain: resolvedDomain,
                computedLabels: ColorMap.computeLabels(resolvedDomain),
            },
        });
        this._ui.refreshLegend(layer);
        this.reportColorStyle(id, layer, { previous });
    }

    /** Only feature properties are portable to a chart row. A dormant binding stays on the layer. */
    private activeColorAttribute(layer: Layer): string | null {
        if (!layer.layerRenderInfo.isColorMap) return null;
        const path = this._thematicSources?.get(layer)?.property;
        return path?.startsWith('properties.') ? path.slice('properties.'.length) : null;
    }

    private reportColorStyle(id: string, layer: Layer, { previous, colorMap }: {
        previous?: string | null;
        colorMap?: ColorMapConfig;
    }): void {
        const colorAttribute = previous === undefined ? undefined : this.activeColorAttribute(layer);
        if (colorAttribute === previous && !colorMap) return;
        this.events?.emit(MapEvent.STYLE_CHANGE, {
            layerId: id,
            changes: {
                ...(colorAttribute !== previous && { colorAttribute }),
                ...(colorMap && { colorMap: structuredClone(colorMap) }),
            },
        });
    }

    /**
     * Warns when a categorical scale has more categories than it has colors (a named scheme's, or a custom palette's).
     *
     * The categories past the last color are all drawn in that last color, so two different categories look alike
     * and nothing else says why.
     *
     * @param id Layer identifier, for the message.
     * @param domain Resolved domain of the layer's color map.
     * @param config Color-map configuration of the layer.
     */
    private warnIfPaletteShort(id: string, domain: ResolvedDomain, config: ColorMapConfig): void {
        if (typeof domain[0] !== 'string') { return; }
        const size = ColorMap.getCategoricalSchemeSize(config.interpolator ?? config);
        if (size === null || domain.length <= size) { return; }
        const source = config.interpolator ? `the ${config.interpolator} scheme` : 'the custom palette';
        console.warn(
            `Layer '${id}': ${domain.length} categories but ${source} has ${size} colors, so the ` +
            `categories past the ${size}th are all drawn in the last color. Use more colors or fewer categories.`
        );
    }

    /**
     * Updates raster layer values and color domain.
     *
     * @param id Layer identifier.
     * @param params Update parameters.
     * @param params.collection GeoTIFF-derived feature collection.
     * @param params.property Dot-path accessor for a flat raster band array on feature properties, or three accessors (red, green, blue) to draw an RGB image.
     * @param params.transferFunction Optional opacity transfer-function configuration. Ignored for RGB.
     * @param params.rgbRange Optional band values mapped to 0 and 255 for RGB.
     * @throws If the layer does not exist, is not a raster layer, or the raster payload/bands/dimensions/range are invalid. Existing raster state is preserved on error.
     */
    updateRaster(id: string, { collection, property, transferFunction, rgbRange }: UpdateRasterParams): void {
        const layer = this._layerManager.searchByLayerId(id);
        if (!layer) {
            throw new Error(`Layer "${id}" not found.`);
        }
        if (layer.layerInfo.typeLayer !== 'raster') {
            throw new Error(`Layer "${id}": raster updates require a raster layer (got '${layer.layerInfo.typeLayer}').`);
        }

        if (collection.features.length === 0) {
            throw new Error(`Layer "${id}": raster update failed because the collection is empty.`);
        }

        const props = collection.features[0].properties;
        if (!props) {
            throw new Error(`Layer "${id}": raster update failed because feature properties are missing.`);
        }

        if (isRgbBands(property)) {
            this.updateRgbRaster(layer as RasterLayer, id, props, property, rgbRange);
            return;
        }

        if (typeof property !== 'string') {
            throw new Error(`Layer "${id}": raster update expected a band path or three RGB band paths.`);
        }
        const rasterValues = toFloat32Band(valueAtPath(props, property));

        if (!rasterValues || rasterValues.length === 0) {
            throw new Error(`Layer "${id}": invalid raster band '${property}'.`);
        }

        const rasterLayer = layer as RasterLayer;
        const expected = rasterLayer.rasterResX * rasterLayer.rasterResY;
        if (rasterValues.length !== expected) {
            throw new Error(`Layer "${id}": expected ${expected} samples for ${rasterLayer.rasterResX}x${rasterLayer.rasterResY} pixels (got ${rasterValues.length}).`);
        }
        const config = layer.layerRenderInfo.colormap.config;
        const band = Array.isArray(props.bands) ? props.bands.find((entry: unknown) =>
            entry !== null && typeof entry === 'object' && 'id' in entry && entry.id === property) : undefined;
        const categories: unknown = band?.categories;
        rasterLayer.setCategoryNames(Array.isArray(categories) && categories.every((value: unknown) => typeof value === 'string')
            ? categories : undefined);
        const resolvedDomain = rasterLayer.resolveColorDomain(rasterValues, config);
        if (transferFunction) rasterLayer.setTransferFunction(transferFunction);
        rasterLayer.loadRaster(rasterValues);

        layer.updateLayerRenderInfo({
            colormap: {
                ...layer.layerRenderInfo.colormap,
                computedDomain: resolvedDomain,
                computedLabels: ColorMap.computeLabels(resolvedDomain),
            },
        });
        rasterLayer.makeLayerDataDirty();
        this._ui.refreshLegend(layer);
        this._ui.refreshLayerList();
    }

    /**
     * Draws three bands of a raster layer as a true-color RGB image.
     *
     * The bands are interleaved into the RGBA payload the raster layer copies
     * as-is, so the layer color map, domain, legend and transfer function do
     * not apply.
     *
     * @param layer Target raster layer.
     * @param id Layer identifier, used in error messages.
     * @param props Feature properties holding the band arrays.
     * @param bands Dot-path accessors for the red, green and blue bands.
     * @param range Optional band values mapped to 0 and 255.
     * @throws If a band is missing, band lengths differ, grid dimensions do not match, or the RGB range is invalid. The layer is left unchanged on error.
     */
    private updateRgbRaster(
        layer: RasterLayer,
        id: string,
        props: Record<string, unknown>,
        bands: RasterRgbBands,
        range?: RasterRgbRange,
    ): void {
        const values = bands.map((band) => toFloat32Band(valueAtPath(props, band)));
        const missing = bands.filter((_, i) => !values[i] || values[i]!.length === 0);
        if (missing.length > 0) {
            throw new Error(`Layer "${id}": invalid raster band(s) ${missing.map((band) => `'${band}'`).join(', ')}.`);
        }

        const source = values as [Float32Array, Float32Array, Float32Array];
        layer.loadRgbRaster(composeRgbRaster(source, range), source);
        layer.makeLayerDataDirty();
        this._ui.refreshLegend(layer);
        this._ui.refreshLayerList();
    }

    /**
     * Updates color-map configuration for a layer.
     *
     * @param id Layer identifier.
     * @param params Color-map update parameters.
     * @returns Nothing. The target layer render configuration is updated in place.
     * A custom categorical palette on an RGB raster decodes the original RGB values once.
     * Later palette updates recolor the decoded classes.
     * Numeric tiles require a continuous scale with a USER domain. The same
     * domain applies across all tiles and zoom levels.
     * @throws If the layer does not exist, or if the custom palette, its domain, or RGB decoding is invalid.
     */
    updateColorMap(id: string, { colorMap }: UpdateColorMapParams): void {
        const layer = this._layerManager.searchByLayerId(id);
        if (!layer) {
            throw new Error(`Layer "${id}" not found.`);
        }
        const rgb = layer.layerInfo.typeLayer === 'raster' && (layer as RasterLayer).rasterMode === 'rgb';
        if (rgb && colorMap.type !== 'categorical') { return; }
        if (layer.layerInfo.typeLayer === 'tiles' && !(layer as TileLayer).hasBands) return;

        const currentConfig = layer.layerRenderInfo.colormap.config;

        const domainSpec = colorMap.domainSpec ?? currentConfig.domainSpec;
        if (colorMap.type !== undefined || colorMap.colors !== undefined) {
            if (colorMap.interpolator !== undefined || colorMap.type === undefined) {
                throw new Error('Custom colors require an explicit type and cannot be combined with an interpolator.');
            }
            ColorMap.validatePalette(colorMap);
        }
        const mergedColorMap: ColorMapConfig = colorMap.type !== undefined
            ? { type: colorMap.type, colors: [...colorMap.colors], domainSpec }
            : colorMap.interpolator !== undefined
                ? { interpolator: colorMap.interpolator, domainSpec }
                : { ...currentConfig, domainSpec };
        if (mergedColorMap.type && domainSpec.type === ColorMapDomainStrategy.USER) {
            ColorMap.resolveDomainFromData([], mergedColorMap);
        }

        // Publish the complete scale after a successful update, including any retained domain policy.
        const reportScale = () => this.reportColorStyle(id, layer, { colorMap: mergedColorMap });
        if (layer instanceof TileLayer) {
            layer.setColorMap(mergedColorMap);
            this._ui.refreshLegend(layer);
            this._ui.refreshLayerList();
            reportScale();
            return;
        }
        const nextColormap = {
            ...layer.layerRenderInfo.colormap,
            config: mergedColorMap,
        };

        if (layer.layerInfo.typeLayer === 'raster') {
            const rasterLayer = layer as RasterLayer;
            const decoded = rgb ? rasterLayer.decodeRgbSource(mergedColorMap) : undefined;
            if (decoded) {
                rasterLayer.setCategoryNames(decoded.names);
                if (decoded.unmatched > 0) {
                    console.warn(`Raster '${id}' has ${decoded.unmatched} unmatched RGB pixel(s); displayed as NoData.`);
                }
            }
            const rasterValues = decoded?.values ?? rasterLayer.rasterValues;
            if (rasterValues.length > 0) {
                const domain = rasterLayer.resolveColorDomain(rasterValues, mergedColorMap);
                nextColormap.computedDomain = domain;
                nextColormap.computedLabels = ColorMap.computeLabels(domain);
                layer.updateLayerRenderInfo({ colormap: nextColormap });
                rasterLayer.loadRaster(rasterValues);
                rasterLayer.makeLayerDataDirty();
                this._ui.refreshLegend(layer);
                if (decoded) this._ui.refreshLayerList();
                reportScale();
                return;
            }
        } else {
            const vectorLayer = layer as VectorLayer | SpriteLayer;
            const source = this._thematicSources?.get(vectorLayer);
            const changedKind = ColorMap.isCategorical(currentConfig.interpolator ?? currentConfig)
                !== ColorMap.isCategorical(mergedColorMap.interpolator ?? mergedColorMap);
            if (source && (currentConfig.type || mergedColorMap.type)) {
                layer.updateLayerRenderInfo({ colormap: nextColormap });
                if (changedKind || currentConfig.type !== mergedColorMap.type || colorMap.domainSpec !== undefined) {
                    this.updateThematic(id, source);
                } else {
                    this._ui.refreshLegend(layer);
                }
                reportScale();
                return;
            }
            const thematicValues = vectorLayer.thematic;
            if (thematicValues.length > 0) {
                const existingDomain = layer.layerRenderInfo.colormap.computedDomain;
                const domain = Array.isArray(existingDomain)
                    && existingDomain.length > 0
                    && existingDomain.every(v => typeof v === 'string')
                    ? existingDomain
                    : ColorMap.resolveDomainFromData(thematicValues, mergedColorMap);
                nextColormap.computedDomain = domain;
                nextColormap.computedLabels = ColorMap.computeLabels(domain);
            }
        }

        layer.updateLayerRenderInfo({ colormap: nextColormap });
        this._ui.refreshLegend(layer);
        reportScale();
    }

    /** The layer currently targeted for hover highlighting and events. */
    get activeHoverLayer(): Layer | null {
        return this._layerManager?.layers?.find(layer => layer.layerRenderInfo.isHover) ?? null;
    }

    /** Sets or removes a tooltip for a layer. It only appears while that layer is hovered. */
    setTooltip(layerId: string, provider: TooltipProvider | null): void {
        if (provider === null) {
            if (this.tooltip?.layerId !== layerId) return;
        } else {
            const layer = this._layerManager.searchByLayerId(layerId);
            if (!(layer instanceof VectorLayer) && !(layer instanceof SpriteLayer)) return;
        }
        this.tooltip = provider ? { layerId, provider } : null;
        this.tooltipElement?.remove();
        this.tooltipElement = null;
    }

    /** @internal Terrain still prepares its visible scene before picks, so sample it less often. */
    get hoverSampleInterval(): number { return this._terrainRenderPath ? 100 : 33; }

    /** @internal Whether pointer motion is needed for hover. */
    get tracksHover(): boolean { return this._layerManager?.layers?.some(layer => layer.layerRenderInfo.isHover) ?? false; }

    /** Session IDs of the loaded source, including features without drawable geometry. */
    getFeatureIds(id: string): readonly AutkId[] {
        const layer = this._layerManager.searchByLayerId(id);
        const entry = layer && this._layerFeatures?.get(layer);
        if (!entry) throw new Error(`Layer "${id}" has no identified features.`);
        return entry.ids.slice();
    }

    private componentsForFeatureIds(layer: VectorLayer | SpriteLayer, ids: readonly AutkId[]): number[] {
        const entry = this._layerFeatures?.get(layer);
        if (!entry || !ids.length) return [];
        if (!entry.componentsById || entry.components !== layer.components) {
            const byId = new Map<AutkId, number[]>();
            layer.components.forEach(({ autkId }, component) => {
                if (autkId === undefined) return;
                const group = byId.get(autkId);
                if (group) group.push(component);
                else byId.set(autkId, [component]);
            });
            entry.componentsById = byId;
            entry.components = layer.components;
        }
        const byId = entry.componentsById;
        return [...new Set(ids)].flatMap(id => byId.get(id) ?? []);
    }

    /** @internal Queues a GPU read for the active hover layer, or a tile lookup when that is a tile layer. */
    queueHover(x: number, y: number, clientX: number, clientY: number): void {
        const layer = this.activeHoverLayer;
        if (!layer || layer.layerRenderInfo.isSkip) return;
        const version = this.hoverVersion;
        if (layer instanceof TileLayer) {
            this._picking.queueHover({ layer, x, y, onHover: tile => {
                if (version !== this.hoverVersion || this.activeHoverLayer !== layer || layer.layerRenderInfo.isSkip) return;
                if (layer.setHoveredTile(tile)) this.reportTileHover(layer, 'pointer');
            } });
            return;
        }
        if (!(layer instanceof VectorLayer) && !(layer instanceof SpriteLayer)) return;
        const layerId = layer.layerInfo.id;
        const components = layer.components;
        this._picking.queueHover({ layer, pickableLayer: layer, x, y, onHover: id => {
            if (version !== this.hoverVersion || this._isDestroyed || this.activeHoverLayer !== layer
                || layer.layerRenderInfo.isSkip || this._layerManager.searchByLayerId(layerId) !== layer
                || layer.components !== components) return;
            const ids = id === null ? [] : featureIdsForComponents(layer, [id]);
            this.updateFeatureHover(layer, ids, 'pointer');
            if (version === this.hoverVersion && this.tooltip?.layerId === layerId) {
                this.showTooltip(this.tooltip.provider, ids[0] ?? null, clientX, clientY);
            }
        } });
    }

    private clearHoveredLayer(layer: PickableLayer | TileLayer): void {
        if (layer instanceof TileLayer) layer.setTileHover([]);
        else layer.setHoveredIds([]);
    }

    private updateFeatureHover(layer: PickableLayer, ids: readonly AutkId[], source: 'pointer' | 'api'): void {
        const next = this.componentsForFeatureIds(layer, ids);
        const previous = this.hovered?.layer === layer ? this.hovered.ids ?? [] : [];
        if (next.length === previous.length && next.every((id, i) => previous[i] === id)) return;
        if (this.hovered && this.hovered.layer !== layer) this.clearHoveredLayer(this.hovered.layer);
        layer.setHoveredIds(next);
        this.hovered = next.length ? { layer, ids: next } : null;
        this._mapEvents.emit(MapEvent.HOVER, {
            kind: 'feature', layerId: layer.layerInfo.id, selection: featureIdsForComponents(layer, next), source,
        });
    }

    private reportTileHover(layer: TileLayer, source: 'pointer' | 'api'): void {
        if (this.hovered && this.hovered.layer !== layer) this.clearHoveredLayer(this.hovered.layer);
        const selection = layer.hoveredTiles;
        this.hovered = selection.size ? { layer } : null;
        this._mapEvents.emit(MapEvent.HOVER, { kind: 'tile', layerId: layer.layerInfo.id, selection, source });
    }

    /** @internal Clears transient hover state and invalidates queued and in-flight reads. */
    resetHover(): void {
        if (!this.tracksHover && !this.hovered && !this.tooltipElement) return;
        this.hoverVersion++;
        this._picking?.queueHover(null);
        this.tooltipElement?.remove();
        this.tooltipElement = null;
        const hovered = this.hovered;
        this.hovered = null;
        if (hovered) {
            const { layer } = hovered;
            this.clearHoveredLayer(layer);
            const layerId = layer.layerInfo.id;
            this._mapEvents.emit(MapEvent.HOVER, layer instanceof TileLayer
                ? { kind: 'tile', layerId, selection: layer.hoveredTiles, source: 'pointer' }
                : { kind: 'feature', layerId, selection: [], source: 'pointer' });
        }
    }

    /**
     * Highlights features or tiles as hovered, as pointer movement would, and emits `MapEvent.HOVER`.
     *
     * The layer's selection is untouched, so a plot can show its hover on the map without
     * clearing the map's selection. Every id is highlighted; an empty list clears the hover
     * set through this method.
     *
     * @param id Layer identifier.
     * @param selection Feature ids to hover, XYZ blocks, or a tile snapshot; `[]` clears.
     * @returns Nothing. Unsupported, hidden, or unknown layers are ignored, and so are more tiles than can be selected.
     * @throws Never throws.
     * @example
     * plot.events.on(PlotEvent.HOVER, ({ selection }) => map.setHover('neighborhoods', selection));
     */
    setHover(id: string, selection: MapSelectionInput): void {
        const layer = this._layerManager.searchByLayerId(id);
        if (!layer?.supportsHighlight || layer.layerRenderInfo.isSkip) return;
        if (layer instanceof TileLayer) {
            const tiles = featureIdsOnly(selection) ? (selection.length ? null : []) : selection;
            if (tiles && layer.setTileHover(tiles)) this.reportTileHover(layer, 'api');
        } else if ((layer instanceof VectorLayer || layer instanceof SpriteLayer) && featureIdsOnly(selection)) {
            this.updateFeatureHover(layer, selection, 'api');
        }
    }

    private showTooltip(provider: TooltipProvider, id: AutkId | null, x: number, y: number): void {
        let content: string | HTMLElement | null = null;
        try { if (id !== null) content = provider(id); }
        catch (error) { console.error('Map tooltip provider failed:', error); }
        if (!content) {
            this.tooltipElement?.remove();
            this.tooltipElement = null;
            return;
        }
        const rect = this.canvas.getBoundingClientRect();
        const owner = this.canvas.ownerDocument;
        const tooltip = this.tooltipElement ?? owner.createElement('div');
        if (!this.tooltipElement) {
            tooltip.setAttribute('role', 'tooltip');
            Object.assign(tooltip.style, { position: 'fixed', pointerEvents: 'none', zIndex: '1000',
                boxSizing: 'border-box', overflow: 'hidden', overflowWrap: 'anywhere', padding: '8px 12px',
                background: '#fff', color: '#18243a', border: '1px solid #dbe2ea', borderRadius: '8px',
                boxShadow: '0 4px 16px rgba(15, 23, 42, 0.16)', font: '13px/1.4 system-ui, sans-serif' });
            owner.body.append(tooltip);
            this.tooltipElement = tooltip;
        }
        const plainText = typeof content === 'string';
        // Preserve line breaks in string tooltips without interpreting them as HTML.
        tooltip.style.whiteSpace = plainText ? 'pre-line' : 'normal';
        tooltip.style.fontWeight = plainText ? '500' : '400';
        tooltip.style.borderInlineStart = plainText ? '3px solid #4269ad' : '';
        if (typeof content === 'string') tooltip.textContent = content;
        else if (tooltip.firstChild !== content || tooltip.childNodes.length !== 1) tooltip.replaceChildren(content);
        tooltip.style.maxWidth = `${Math.max(0, rect.width)}px`;
        tooltip.style.maxHeight = `${Math.max(0, rect.height)}px`;
        const { width, height } = tooltip.getBoundingClientRect();
        const gap = 10;
        tooltip.style.left = `${Math.max(rect.left, Math.min(rect.right - width, x + gap + width > rect.right ? x - gap - width : x + gap))}px`;
        tooltip.style.top = `${Math.max(rect.top, Math.min(rect.bottom - height, y + gap + height > rect.bottom ? y - gap - height : y + gap))}px`;
    }

    /**
     * Updates one or more render properties of a layer.
     *
     * @param id Layer identifier.
     * @param params Render update parameters.
     * @param params.renderInfo Render properties to update.
     * @param options.keepSelection Leaves highlighted what a change of `isClick` clears otherwise.
     * @returns Nothing. The target layer render state is updated in place.
     * @throws If the layer does not exist.
     * @example
     * // Clicks go to the roads from here on. The parcels stay lit.
     * map.updateRenderInfo('roads', { isClick: true }, { keepSelection: true });
     */
    updateRenderInfo(
        id: string,
        params: UpdateRenderInfoParams | Partial<LayerRenderInfo>,
        { keepSelection = false }: UpdateRenderInfoOptions = {},
    ): void {
        const layer = this._layerManager.searchByLayerId(id);
        if (!layer) {
            throw new Error(`Layer "${id}" not found.`);
        }

        const info = 'renderInfo' in params ? params.renderInfo : params;

        const nextInfo: Partial<LayerRenderInfo> = { ...info };
        if (layer.layerInfo.typeLayer === 'tiles') {
            // Only numeric tiles with a shared color scale have a legend.
            if (!layer.supportsColorMap) delete nextInfo.isColorMap;
            delete nextInfo.colormap;
            if (!layer.supportsPicking) {
                if (nextInfo.isClick || nextInfo.isHover) console.warn(`Layer '${id}': tiles cannot be selected on a map with terrain.`);
                delete nextInfo.isClick;
                delete nextInfo.isHover;
            }
        }

        let needsLegend = false;
        let needsLayerList = false;

        if ('isColorMap' in nextInfo || nextInfo.colormap) {
            needsLegend = true;
            needsLayerList = true;
        }
        if ('isSkip' in info) {
            needsLayerList = true;
        }
        if ('isClick' in nextInfo) {
            if (nextInfo.isClick === true) {
                this.deactivateOtherClickLayers(id, keepSelection);
            } else if (nextInfo.isClick === false) {
                if (!keepSelection) layer.setSelection([]);
                nextInfo.pickedComps = undefined;
            }
            needsLayerList = true;
        }
        if ('isHover' in nextInfo) {
            if (nextInfo.isHover === true) {
                this.deactivateOtherHoverLayers(id);
                if (this.hovered && this.hovered.layer !== layer) this.resetHover();
            } else if (nextInfo.isHover === false && this.hovered?.layer === layer) {
                this.resetHover();
            }
            needsLayerList = true;
        }
        const previousColor = needsLegend ? this.activeColorAttribute(layer) : null;
        const prevSkip = Boolean(layer.layerRenderInfo.isSkip);
        if (nextInfo.isSkip && (this.hovered?.layer === layer || layer.layerRenderInfo.isHover)) this.resetHover();
        const previousLens = layer.lensId;
        layer.updateLayerRenderInfo(nextInfo);
        if (layer.lensId !== previousLens || 'lensMode' in nextInfo || 'lensCriterion' in nextInfo) {
            this.pickVersion++;
            if (this.hovered?.layer === layer) this.resetHover();
        }

        if ('isSkip' in nextInfo && Boolean(layer.layerRenderInfo.isSkip) !== prevSkip) {
            this.events.emit(MapEvent.LAYER_VISIBILITY, {
                layerId: id,
                visible: !layer.layerRenderInfo.isSkip,
            });
        }
        if (needsLegend) {
            this._ui.refreshLegend(layer);
            this.reportColorStyle(id, layer, { previous: previousColor, colorMap: nextInfo.colormap?.config });
        }
        if (needsLayerList) { this._ui.refreshLayerList(); }
        if ('isSkip' in nextInfo && layer.layerInfo.typeLayer === 'tiles') { this.refreshAttribution(); }
    }

    /** @internal Notify listeners when a control or layer lifecycle change clears a selection. */
    reportSelectionClear(layer: Layer): void {
        const layerId = layer.layerInfo.id;
        this._mapEvents.emit(MapEvent.CLICK, layer instanceof TileLayer
            ? { kind: 'tile', layerId, selection: layer.selectedTiles, hit: null }
            : { kind: 'feature', layerId, selection: [], hit: null });
    }

    /**
     * Removes all layers matching the provided id.
     *
     * @param id Layer identifier.
     * @returns Nothing. Matching layers are removed from the map.
     * @throws Never throws. Unknown ids are silently ignored.
     */
    removeLayer(id: string): void {
        const removed = this._layerManager.searchByLayerId(id);
        if (removed && (this.hovered?.layer === removed || removed.layerRenderInfo.isHover)) this.resetHover();
        const reportClear = removed?.hasSelection && removed.layerRenderInfo.isClick;
        if (reportClear) removed.setSelection([]);
        if (this.tooltip?.layerId === id) this.tooltip = null;
        this._layerManager.removeLayerById(id);
        if (removed) this._picking.invalidatePickCache();
        if (reportClear) this.reportSelectionClear(removed);
        this._ui.handleLayerRemoved(id);
        this._ui.refreshLayerList();
        this.refreshAttribution();

        if (removed) {
            this.requestRender();
        }
    }

    /**
     * Sets the order the map draws its layers in, bottom first.
     *
     * Without one, the map draws its layers in the order by type: tile layers
     * first, then surface, parks, water and roads layers, then every other
     * layer in the order it was loaded, so a raster loaded before the roads
     * still covers them. With an order set:
     *
     * - the layers listed are drawn in the order given;
     * - the layers not listed keep their order among themselves;
     * - a layer moves past another only when the order requires it: of the
     *   stacks that meet both rules, the map draws the one that reverses the
     *   fewest pairs of layers compared with the order by type, and of those,
     *   the one where each listed layer is as low as it can be.
     *
     * A layer loaded later takes its place by the same rule. Buildings are
     * drawn with depth over the other layers wherever they are, so the order
     * leaves them out: listing them changes nothing. An empty list returns to
     * the order by type.
     *
     * @param ids Layer ids, bottom first.
     * @returns Nothing. The layer list and the credits, which follow the order,
     * are refreshed and a frame is requested.
     * @throws Never throws.
     * @example
     * map.setLayerOrder(['surface', 'heat', 'roads']); // the heat raster under the roads
     * @example
     * // With surface, roads, heat and stops drawn in that order by type:
     * map.setLayerOrder(['stops', 'surface']);
     * // Drawn: stops, surface, roads, heat. Moving the surface up over the
     * // stops instead would reverse as many pairs, and it would draw the surface
     * // over the roads and the heat; the map keeps the listed layers lower.
     */
    setLayerOrder(ids: string[]): void {
        this._layerManager.setLayerOrder(ids);
        this._ui.refreshLayerList();
        this.refreshAttribution();
        this.requestRender();
    }

    /** Returns the visible 2D layer IDs in draw order, bottom first. */
    getLayerOrder(): string[] {
        return this._layerManager.layers
            .filter(layer => !layer.layerRenderInfo.isSkip && !(layer instanceof Triangles3DLayer))
            .map(layer => layer.layerInfo.id);
    }

    /**
     * Replaces the highlighted selection of a supported layer, independently of click-picking state.
     *
     * @param id Layer identifier.
     * @param selection Session IDs to highlight, XYZ blocks, or a tile snapshot; an empty array clears them.
     * @returns Nothing. Unsupported layers are ignored.
     * @throws Never throws.
     */
    setSelection(id: string, selection: MapSelectionInput): void {
        const layer = this._layerManager.searchByLayerId(id);
        if (!layer?.supportsHighlight) return;
        if (layer instanceof TileLayer) layer.setSelection(selection);
        else if ((layer instanceof VectorLayer || layer instanceof SpriteLayer) && featureIdsOnly(selection)) {
            layer.setSelection(this.componentsForFeatureIds(layer, selection));
        }
    }

    /**
     * Replaces the hidden components of a vector layer.
     *
     * @param id Layer identifier.
     * @param selection Session IDs to hide. Pass an empty array to show all components.
     * @returns Nothing. Non-vector layers are ignored.
     * @throws Never throws.
     */
    setSkipped(id: string, selection: readonly AutkId[]): void {
        const layer = this._layerManager.searchByLayerId(id);
        if (!(layer instanceof VectorLayer) && !(layer instanceof SpriteLayer)) {
            return;
        }

        if (this.tracksHover) this.resetHover();
        layer.setSkipped(this.componentsForFeatureIds(layer, selection));
    }

    /** Highlights component numbers on a layer loaded through loadMesh. */
    setComponentSelection(id: string, components: readonly number[]): void {
        const layer = this._layerManager.searchByLayerId(id);
        if (layer?.supportsHighlight && !(layer instanceof TileLayer) && !this._layerFeatures?.has(layer)) layer.setSelection([...components]);
    }

    /** Hides component numbers on a layer loaded through loadMesh. */
    setSkippedComponents(id: string, components: readonly number[]): void {
        const layer = this._layerManager.searchByLayerId(id);
        if (!(layer instanceof VectorLayer) && !(layer instanceof SpriteLayer) || this._layerFeatures?.has(layer)) return;
        if (this.tracksHover) this.resetHover();
        layer.setSkipped([...components]);
    }

    /** Removes elevation while preserving imagery, data layers, origin, and camera. */
    removeTerrain(): void {
        if (!this._terrainRenderPath) return;
        this._terrainRenderPath.destroy();
        this._terrainRenderPath = null;
        this._picking.invalidatePickCache();
        this.clearTerrainTiles();
        this.updateTilePicking();
        this._selectionOverlay?.scheduleRender();
        this.requestRender();
    }

    /** Takes Click, Hover and the selection off tile layers when the map gets terrain, and offers them again without it. */
    private updateTilePicking(): void {
        const onTerrain = this._terrainRenderPath !== null;
        for (const layer of this._layerManager.layers) {
            if (!(layer instanceof TileLayer) || layer.supportsPicking === !onTerrain) continue;
            if (layer.layerRenderInfo.isHover || this.hovered?.layer === layer) this.resetHover();
            const reportClear = onTerrain && layer.hasSelection;
            layer.setOnTerrain(onTerrain);
            if (reportClear) this.reportSelectionClear(layer);
            this._ui.refreshLayerList();
        }
    }

    /**
     * Loads elevation tiles or a normalized raster into the shared terrain renderer.
     * Imagery is optional and is loaded independently with loadTiles(). An existing
     * workspace origin and camera are reused. On an empty map, set the view before loading elevation tiles;
     * a raster can initialize its own origin and view from its bounds.
     * Without visible imagery, loaded surface layers supply the terrain geometry,
     * preserving their boundaries and holes. Visible tiles or RGB rasters retain
     * the larger elevation mesh. Maps without surface layers also retain that mesh.
     * @param params Elevation source and terrain options.
     * @throws If coordinates, source, or options are invalid, or GPU setup fails.
     * @example
     * map.loadTerrain({ source: TERRAIN_TILE_SOURCES.awsTerrarium });
     */
    loadTerrain({ source, validation, levels, windowSize, zoomBias, maxCachedTiles, verticalScale, composeBudgetMs, overlaySize }: LoadTerrainParams): void {
        const qualityOptions = resolveElevationValidation(validation);
        const workspaceCrs = this._workspaceCrs;
        const metresPerUnit = crsMetresPerUnit(workspaceCrs);
        if (!(metresPerUnit && metresPerUnit > 0)) throw new Error('Terrain requires projected linear units (a metre-based or other linear workspace CRS).');
        if (!source || typeof source !== 'object') throw new Error('Terrain requires an elevation source.');
        if (verticalScale !== undefined && (!Number.isFinite(verticalScale) || verticalScale <= 0)) {
            throw new Error('Terrain verticalScale must be finite and positive.');
        }
        const raster = 'collection' in source;
        const resolved = raster ? null : resolveTerrainTileSource(source);
        const size = overlaySize ?? (raster ? 4096 : 2048);
        if (!Number.isSafeInteger(size) || size < 64 || size > 4096) {
            throw new Error('Terrain overlaySize must be an integer from 64 to 4096.');
        }
        const hadOrigin = this.layerManager.hasOrigin;
        const origin = hadOrigin ? this.layerManager.origin : raster ? computeOrigin(source.collection as FeatureCollection) : null;
        if (!origin) throw new Error('Terrain tiles require an existing map origin; set the view first.');
        const heights = raster ? heightfieldFromRaster(source.collection, source.property, origin, !!qualityOptions) : new TileHeightSource({
            source: resolved!, crs: workspaceCrs, origin: [origin[0]!, origin[1]!],
            centre: [this._camera.getLookAt()[0], this._camera.getLookAt()[1]],
            levels, windowSize, zoomBias, maxCachedTiles, verticalScale, composeBudgetMs, validation,
            onChange: () => {
                this.requestRender();
                this._selectionOverlay?.scheduleRender();
            },
            onError: (tile, error, permanent) => {
                if (this._reportedTerrainErrors >= MAX_REPORTED_TERRAIN_ERRORS) return;
                this._reportedTerrainErrors++;
                const reason = error instanceof Error ? error.message : String(error);
                console.warn(`Terrain tiles: tile ${tile.z}/${tile.x}/${tile.y} ${permanent ? 'is unavailable' : 'failed to load'}: ${reason}`
                    + (this._reportedTerrainErrors === MAX_REPORTED_TERRAIN_ERRORS ? ' (further tile errors are not reported)' : ''));
            },
        });
        let qualityStats = null;
        if (!(heights instanceof TileHeightSource) && qualityOptions) {
            const scale = crsScaleAt(workspaceCrs, [origin[0], origin[1]]);
            const result = validateElevationGrid(heights.data, heights.width, heights.height,
                Math.max(heights.cellSizeX / scale.x, heights.cellSizeY / scale.y)
                    * Math.cos(crsToLonLat(workspaceCrs, origin[0], origin[1])[1] * Math.PI / 180), qualityOptions);
            qualityStats = result.stats;
            heights.data = result.values;
            let min = Infinity, max = -Infinity;
            for (let i = 0; i < heights.data.length; i++) {
                if (!Number.isFinite(heights.data[i])) heights.data[i] = 0; // display fallback; unresolved count remains explicit
                min = Math.min(min, heights.data[i]); max = Math.max(max, heights.data[i]);
            }
            heights.minHeight = min; heights.maxHeight = max;
        }
        const rasterScale = (verticalScale ?? 1) / metresPerUnit;
        if (!(heights instanceof TileHeightSource) && rasterScale !== 1) {
            heights.data = Float32Array.from(heights.data, height => height * rasterScale);
            heights.minHeight *= rasterScale;
            heights.maxHeight *= rasterScale;
        }
        let path: TerrainMapRenderPath;
        try {
            path = new TerrainMapRenderPath(this._renderer, this._camera, this._layerManager, this._picking,
                this._style, heights instanceof TileHeightSource ? heights : new StaticHeightSource(heights),
                () => this.requestRender(), size, !hadOrigin,
                (outlineWidth, unitsPerPx) => this.getSelectionOverlayLayers(outlineWidth, unitsPerPx),
                () => this._drawnShapes.renderOverTerrain(this));
        } catch (error) {
            if (heights instanceof TileHeightSource) heights.destroy();
            throw error;
        }
        this._terrainRenderPath?.destroy();
        this.clearTerrainTiles();
        if (!hadOrigin && raster) this.layerManager.initializeOrigin(source.collection);
        this._terrainRenderPath = path;
        this._terrainValidation = qualityStats;
        this._terrainTiles = heights instanceof TileHeightSource ? heights : null;
        this._terrainCredits = resolved?.attribution ?? [];
        this._reportedTerrainErrors = 0;
        this.updateTilePicking();
        this.refreshAttribution();
        this._selectionOverlay?.scheduleRender();
        this.requestRender();
    }

    /** Validation diagnostics shared by tile and normalized raster terrain. Null when disabled or absent. */
    getTerrainValidationStats(): ElevationValidationStats | null {
        return this._terrainTiles?.stats.validation ?? (this._terrainValidation ? { ...this._terrainValidation } : null);
    }

    /**
     * Statistics of the streamed terrain: the zoom of each window, how many
     * tiles are wanted and ready, samples still missing, and the request queue.
     * Read-only; it never triggers rendering, so it is safe to poll on a timer.
     *
     * @returns The statistics, or `null` when terrain does not stream from tiles.
     * @throws Never throws.
     * @example
     * const stats = map.getTerrainTileStats();
     */
    getTerrainTileStats(): TerrainTileStats | null {
        return this._terrainTiles ? this._terrainTiles.stats : null;
    }

    /**
     * Forgets the terrain timings recorded so far, so the next ones describe one scenario.
     *
     * @returns Nothing; does nothing when terrain does not stream from tiles.
     * @throws Never throws.
     * @example
     * map.resetTerrainTileTiming(); // then pan, then read map.getTerrainTileStats()?.timing
     */
    resetTerrainTileTiming(): void {
        this._terrainTiles?.resetTiming();
    }

    /** Forgets the streamed terrain of a terrain path that was just destroyed. */
    private clearTerrainTiles(): void {
        this._terrainTiles = null;
        this._terrainValidation = null;
        if (this._terrainCredits.length > 0) {
            this._terrainCredits = [];
            this.refreshAttribution();
        }
    }

    /**
     * Updates debug options for the active terrain render path.
     *
     * Calls before terrain mode is enabled are ignored.
     *
     * @param options Partial terrain debug flags to merge with existing options.
     * @returns Nothing.
     * @throws Never throws.
     * @example
     * map.updateTerrainDebug({ showMesh: true, enableCulling: false });
     */
    updateTerrainDebug(options: Partial<TerrainDebugOptions>): void {
        if (!this._terrainRenderPath) {
            return;
        }

        this._terrainRenderPath.updateDebug(options);
        this.requestRender();
    }

    /**
     * Resets the camera for the active render mode.
     *
     * In terrain mode the camera frames the heightfield bounds; otherwise it
     * returns to the default flat map view.
     *
     * @returns Nothing. The camera state and viewport matrices are updated.
     * @throws Never throws.
     * @example
     * map.resetCamera();
     */
    resetCamera(): void {
        (this._terrainRenderPath ?? this._flatRenderPath).resetCamera();
        this.emitCameraEvent('end', 'api');
    }

    /**
     * Moves the camera, looking straight down, so a rectangle fits the viewport.
     *
     * A flat map starts at the middle of its first layer from a fixed height, which can show nothing of a spread-out
     * collection. Call this after loading the layers to frame them: without an argument it frames the collection that
     * set the map origin (the first one loaded), otherwise the rectangle given, in workspace CRS coordinates. In
     * terrain mode, which frames its heightfield itself, or before any layer is loaded, it does nothing. Nothing
     * calls it for you, so existing maps keep their view.
     *
     * @param bounds Optional rectangle `[minX, minY, maxX, maxY]` in the workspace CRS (not the `sourceCrs` of a
     * reprojected collection; convert longitude/latitude with `reprojectBounds()` from autk-core).
     * @param options Optional framing options, such as `height` to fit the rectangle at roof elevation instead of ground level.
     * @returns Nothing. The camera is moved and a frame is requested.
     * @throws Never throws.
     * @example
     * await map.init();
     * map.loadCollection('parks', { collection });
     * map.fitBounds();
     */
    fitBounds(bounds?: MapBounds, options: FitBoundsOptions = {}): void {
        if (this._terrainRenderPath || !this._layerManager.hasOrigin) { return; }
        const world = bounds ?? this._layerManager.bounds;
        if (!world) { return; }
        const [originX, originY] = this._layerManager.origin;
        const localBounds: MapBounds = [world[0] - originX, world[1] - originY, world[2] - originX, world[3] - originY];
        if (options.height !== undefined) {
            this._flatRenderPath.fitBounds(localBounds, options);
        } else {
            this._flatRenderPath.fitBounds(localBounds);
        }
        this.requestRender();
        this.emitCameraEvent('end', 'api');
    }

    /**
     * Toggles terrain overlay bounds debug rendering.
     *
     * The call is ignored with a warning when terrain mode is disabled.
     *
     * @returns Nothing.
     * @throws Never throws.
     * @example
     * map.toggleTerrainOverlayBoundsDebug();
     */
    toggleTerrainOverlayBoundsDebug(): void {
        if (!this._terrainRenderPath) {
            console.warn('Terrain overlay bounds debug requires terrain mode.');
            return;
        }

        this._terrainRenderPath.toggleOverlayBoundsDebug();
        this.requestRender();
    }

    /** Synchronizes the viewport immediately after changing the canvas layout. */
    resize(): void {
        if (this._isInitialized && !this._isDestroyed) this._resizeEvents.resize(true);
    }

    /**
     * Starts rendering, either on every frame or only when the picture changes.
     *
     * By default it draws once and then only when something changes.
     * A number, `{ fps }`, or `{ onDemand: false }` starts a continuous loop.
     * In on-demand mode:
     * camera navigation and resizing, layer loads, updates and removals, style
     * changes, picking and terrain changes each request a frame, and changes
     * made before the next frame are drawn once. Direct mutations are not
     * observed: mark CPU data or uniforms dirty when necessary, then call
     * {@link AutkMap.requestRender} to draw the updated resources.
     *
     * Calling `draw` again replaces the current mode, so a map that is already
     * drawing continuously can be switched to on-demand rendering and back.
     *
     * @param options Target frames per second for the continuous loop (default `60`, `0` renders as fast as possible), or {@link MapDrawOptions}.
     * @returns Nothing. Rendering is scheduled via `requestAnimationFrame`.
     * @throws Never throws.
     * @example
     * map.draw();                    // draw only when something changes
     * map.draw(30);                  // redraw continuously at 30 fps
     * map.draw({ onDemand: false }); // redraw continuously at 60 fps
     */
    draw(options: number | MapDrawOptions = {}) {
        if (this._isDestroyed) {
            return;
        }

        if (this._animationFrameId !== null) {
            cancelAnimationFrame(this._animationFrameId);
            this._animationFrameId = null;
        }

        const settings: MapDrawOptions = typeof options === 'number' ? { fps: options } : options;
        this._onDemand = settings.onDemand ?? (settings.fps === undefined);
        if (this._onDemand) {
            this.requestRender();
            return;
        }

        const fps = settings.fps ?? 60;
        let previousDelta = 0;

        const update = (currentDelta: number) => {
            if (this._isDestroyed) {
                this._animationFrameId = null;
                return;
            }

            this._animationFrameId = requestAnimationFrame(update);
            const delta = currentDelta - previousDelta;

            if (fps && delta < 1000 / fps) {
                return;
            }

            this.render();
            previousDelta = currentDelta;
        };

        this._animationFrameId = requestAnimationFrame(update);
    }

    /**
     * Schedules one frame when the map renders on demand.
     *
     * Calls made before that frame runs are merged into it, so a burst of
     * changes is drawn once. The map already requests a frame after every change
     * it can observe; call this after changing anything else that affects the
     * picture, such as a layer's GPU resources written directly.
     *
     * Does not upload changed CPU buffers or refresh cached uniforms by itself;
     * use the update APIs or mark the corresponding layer state dirty first.
     * Has no effect before `draw()`, in continuous mode, or after `destroy()`.
     *
     * @returns Nothing. The frame is scheduled via `requestAnimationFrame`.
     * @throws Never throws.
     * @example
     * map.draw({ onDemand: true });
     * // ...after changing something the map cannot observe:
     * map.requestRender();
     */
    requestRender(): void {
        if (this._isDestroyed || !this._onDemand) return;
        this._sceneRenderPending = true;
        this.requestPickingFrame();
    }

    /** @internal Schedules input readback; a pending scene redraw always takes priority. */
    requestPickingFrame(): void {
        if (this._isDestroyed || !this._onDemand || this._animationFrameId !== null) return;
        this._animationFrameId = requestAnimationFrame(() => {
            this._animationFrameId = null;
            const pickOnly = !this._sceneRenderPending && !this._terrainRenderPath;
            this._sceneRenderPending = false;
            if (!this._isDestroyed) this.render(pickOnly);
        });
    }

    /** @internal Registers a cleanup callback invoked when `destroy()` runs. */
    onDestroy(listener: () => void): () => void {
        if (this._isDestroyed) {
            listener();
            return () => {};
        }
        (this._destroyListeners ??= new Set()).add(listener);
        return () => {
            this._destroyListeners?.delete(listener);
        };
    }

    private _destroyListeners?: Set<() => void>;

    /**
     * Tears down map resources, event bindings, and GPU allocations.
     *
     * @returns Nothing. Repeated calls after destruction are ignored.
     * @throws Never throws.
     * @example
     * map.destroy();
     */
    destroy(): void {
        if (this._isDestroyed) {
            return;
        }
        this._isDestroyed = true;
        this.cancelFlight();

        if (this._destroyListeners) {
            for (const listener of [...this._destroyListeners]) {
                listener();
            }
            this._destroyListeners.clear();
        }

        if (this._animationFrameId !== null) {
            cancelAnimationFrame(this._animationFrameId);
            this._animationFrameId = null;
        }

        this._keyEvents.destroyEvents();
        this._mouseEvents.destroyEvents();
        this.resetHover();
        this.lensTool?.destroy();
        this._drawnShapes.destroy();
        this._picking.destroy();
        this._resizeEvents.destroyEvents();
        this._terrainRenderPath?.destroy();
        this._terrainRenderPath = null;

        this._terrainTiles = null;
        this._terrainValidation = null;
        this._terrainCredits = [];

        this._style.setChangeListener(null);
        this._layerManager.layers.forEach((layer) => {
            layer.setChangeListener(null);
            layer.destroy();
        });
        this._layerManager.clear();

        this._selectionOverlay?.destroy();
        this._selectionOverlay = null;
        this.destroySelectionLayers();
        this._selectionLayersDirty = false;
        for (const unsubscribe of this._namedSelectionUnsubs.values()) {
            unsubscribe();
        }
        this._namedSelectionUnsubs.clear();
        this._namedSelections = [];
        this._activeNamedSelection = null;
        this._selectionTool = 'none';
        this._isInitialized = false;

        this._ui.destroy();
        this.controlState.destroy();
        PipelineBuildingSSAO.releaseSharedState(this._renderer);
        this._renderer.destroy();
    }

    /**
     * Executes one render frame, including normal and picking passes.
     *
     * @returns Nothing. Rendering commands are recorded and submitted to the GPU.
     */
    private render(pickOnly = false) {
        try {
            const start = performance.now();
            this._renderFrame(pickOnly);
            const end = performance.now();
            if (!pickOnly) this._frameStats.record(end - start, end);
        } catch (error) {
            if (!this._renderErrorLogged) {
                console.warn('AutkMap render skipped:', error);
                this._renderErrorLogged = true;
            }
        }
    }

    /**
     * Executes one render frame, including normal and picking passes.
     * 
     * @returns Nothing. Rendering commands are recorded and submitted to the GPU.
     */
    private _renderFrame(pickOnly: boolean) {
        this._camera.update();
        if (this._terrainRenderPath) {
            this._terrainRenderPath.renderFrame();
            return;
        }

        this._flatRenderPath.renderFrame(pickOnly);
    }

    /**
     * Clears picking state from every layer except the requested one.
     *
     * @param activeLayerId Identifier of the layer that should remain pick-enabled.
     * @param keepSelection Whether the other layers keep their highlighted features.
     * @returns Nothing. Other pick-enabled layers are deactivated.
     */
    private deactivateOtherClickLayers(activeLayerId: string, keepSelection: boolean): void {
        this._layerManager.layers.forEach((otherLayer) => {
            if (otherLayer.layerInfo.id === activeLayerId || !otherLayer.layerRenderInfo.isClick) {
                return;
            }

            if (!keepSelection) otherLayer.setSelection([]);
            otherLayer.updateLayerRenderInfo({ isClick: false, pickedComps: undefined });
        });
    }

    /** Keeps one hover layer, mirroring the exclusive click layer. */
    private deactivateOtherHoverLayers(activeLayerId: string): void {
        this._layerManager.layers.forEach((otherLayer) => {
            if (otherLayer.layerInfo.id !== activeLayerId && otherLayer.layerRenderInfo.isHover) {
                otherLayer.updateLayerRenderInfo({ isHover: false });
            }
        });
    }

    /**
     * Creates a polygon-based vector layer from GeoJSON.
     *
     * @param layerName Target layer id.
     * @param geojson Source feature collection.
     * @param typeLayer Layer type.
     * @param property Optional value extractor used to initialize thematic data.
     * @returns Nothing. The layer is created when triangulation succeeds.
      */
    private createPolygonsLayer(layerName: string, geojson: FeatureCollection, typeLayer: LayerType, property?: string) {
        const layerInfo: LayerInfo = {
            id: `${layerName}`,
            typeLayer: typeLayer,
        };

        const layerRenderInfo: LayerRenderInfo = {
            opacity: 1.0,
            colormap: { config: this.defaultColorMap() },
            isColorMap: false,
            isClick: false,
            isSkip: false,
        };

        const polygon = typeLayer === 'polygons'
            ? TriangulatorPolygons.buildMeshWithBorder(geojson, this.layerManager.origin, layerName, true)
            : undefined;
        const layerMesh = polygon?.mesh ?? TriangulatorPolygons.buildMesh(geojson, this.layerManager.origin, layerName, true);
        if (!layerMesh[0].some(chunk => (chunk.indices?.length ?? 0) >= 3) || layerMesh[1].length === 0) {
            throw new Error(
                `Layer "${layerName}" was not created: its ${geojson.features.length} feature(s) gave an empty ${typeLayer} mesh. ` +
                'Check that the collection has features with polygon or line geometry. A table loaded after the first one ' +
                "can also be clipped to nothing by the workspace extent, which the first geometry table sets (see AutkDb)."
            );
        }

        let layerBorder: [LayerData['border'], LayerData['borderComponents']];
        if (polygon) {
            layerBorder = polygon.border;
            if (!layerBorder[0] || !layerBorder[1] || layerBorder[0].length === 0 || layerBorder[1].length === 0) {
                throw new Error(`Layer "${layerName}" was not created: its ${geojson.features.length} feature(s) gave an empty border mesh.`);
            }
        } else {
            layerBorder = [[], []];
        }

        const layerData = {
            packed: true,
            geometry: layerMesh[0],
            components: layerMesh[1],
            border: layerBorder[0],
            borderComponents: layerBorder[1],
            thematic: layerMesh[1].map(() => {
                return {
                    value: 0,
                    valid: 1,
                };
            }),
        };

        this.createLayer(layerInfo, layerRenderInfo, layerData);

        if (property) {
            try {
                this.applyThematic(layerName, { collection: geojson, property }, true);
            } catch (error) {
                this._layerManager.removeLayerById(layerName);
                throw error;
            }
        }
    }

    /**
     * Creates a width-independent centerline layer from GeoJSON for shader expansion.
     *
     * @param layerName Target layer id.
     * @param geojson Source feature collection.
     * @param typeLayer Layer type.
     * @param property Optional value extractor used to initialize thematic data.
     * @returns Nothing. The layer is created when valid centerline data is available.
      */
    private createPolylinesLayer(layerName: string, geojson: FeatureCollection, typeLayer: 'roads' | 'polylines', property?: string) {
        const layerInfo: LayerInfo = {
            id: `${layerName}`,
            typeLayer: typeLayer,
        };

        const layerRenderInfo: LayerRenderInfo = {
            opacity: 1.0,
            colormap: { config: this.defaultColorMap() },
            isColorMap: false,
            isClick: false,
            isSkip: false,
        };

        const lines = PolylineBuilder.build(geojson, this.layerManager.origin, layerName, typeLayer, true);
        if (lines.geometry.length === 0 || lines.components.length === 0) {
            throw new Error(`Layer "${layerName}" was not created: its ${geojson.features.length} feature(s) gave an empty ${typeLayer} mesh.`);
        }
        if (typeLayer === 'roads') {
            layerRenderInfo.polylinesWidthByComponent = lines.widths;
        } else {
            layerRenderInfo.polylinesWidth = DEFAULT_LINE_WIDTH;
        }

        const layerData = {
            packed: true,
            geometry: lines.geometry,
            components: lines.components,
            polylineAttributes: lines.attributes,
            thematic: lines.components.map(() => {
                return {
                    value: 0,
                    valid: 1,
                };
            }),
        };

        this.createLayer(layerInfo, layerRenderInfo, layerData);

        if (property) {
            try {
                this.applyThematic(layerName, { collection: geojson, property }, true);
            } catch (error) {
                this._layerManager.removeLayerById(layerName);
                throw error;
            }
        }
    }

    /**
     * Creates a point-based vector layer from GeoJSON.
     *
     * @param layerName Target layer id.
     * @param geojson Source feature collection.
     * @param typeLayer Layer type.
     * @param property Optional value extractor used to initialize thematic data.
     * @returns Nothing. The layer is created when valid point instances are available.
      */
    private createPointsLayer(layerName: string, geojson: FeatureCollection, typeLayer: LayerType, property?: string) {
        const layerInfo: LayerInfo = {
            id: `${layerName}`,
            typeLayer: typeLayer,
        };

        const layerRenderInfo: LayerRenderInfo = {
            opacity: 1.0,
            colormap: { config: this.defaultColorMap() },
            isColorMap: false,
            isClick: false,
            isSkip: false,
        };

        const pointInstances = TriangulatorPoints.buildInstances(geojson, this.layerManager.origin, layerName);
        if (pointInstances.instances.length === 0 || pointInstances.components.length === 0) {
            throw new Error(`Layer "${layerName}" was not created: its ${geojson.features.length} feature(s) gave an empty points layer.`);
        }

        const layerData = {
            geometry: [],
            components: pointInstances.components,
            pointInstances: pointInstances.instances,
            pointInstanceCount: pointInstances.instances.length / 2,
            thematic: pointInstances.components.map(() => {
                return {
                    value: 0,
                    valid: 1,
                };
            }),
        };

        this.createLayer(layerInfo, layerRenderInfo, layerData);

        if (property) {
            try {
                this.applyThematic(layerName, { collection: geojson, property }, true);
            } catch (error) {
                this._layerManager.removeLayerById(layerName);
                throw error;
            }
        }
    }

    /**
     * Creates a buildings vector layer from GeoJSON.
     *
     * @param layerName Target layer id.
     * @param geojson Source feature collection.
     * @param property Optional value extractor used to initialize thematic data.
     * @returns Nothing. The layer is created when triangulation succeeds.
     */
    private createBuildingsLayer(layerName: string, geojson: FeatureCollection, property?: string, buildingsZeroHeight?: boolean) {
        const layerInfo: LayerInfo = {
            id: `${layerName}`,
            typeLayer: 'buildings',
        };

        const layerRenderInfo: LayerRenderInfo = {
            opacity: 1.0,
            colormap: { config: this.defaultColorMap() },
            isColorMap: false,
            isClick: false,
            isSkip: false,
        };

        const layerMesh = TriangulatorBuildings.buildPackedMesh(geojson, this.layerManager.origin, buildingsZeroHeight, layerName, undefined, this._workspaceCrs);
        if (layerMesh.geometry.indices.length < 3 || layerMesh.components.length === 0) {
            throw new Error(`Layer "${layerName}" was not created: its ${geojson.features.length} feature(s) gave an empty buildings mesh.`);
        }

        const layerData = {
            geometry: [layerMesh.geometry],
            packed: true,
            components: layerMesh.components,
            thematic: layerMesh.components.map(() => {
                return {
                    value: 0,
                    valid: 1,
                };
            }),
        };

        this.createLayer(layerInfo, layerRenderInfo, layerData);

        if (property) {
            try {
                this.applyThematic(layerName, { collection: geojson, property }, true);
            } catch (error) {
                this._layerManager.removeLayerById(layerName);
                throw error;
            }
        }
    }

    /**
     * Creates a raster layer from a GeoTIFF-derived feature collection.
     *
     * @param layerName Target layer id.
     * @param geotiff GeoTIFF-derived feature collection.
     * @param property Feature-property path selecting the raster band array, or three paths for an RGB image.
     * @param rgbRange Optional band values mapped to 0 and 255 for an RGB image.
     * @returns Nothing. The raster layer is created and initialized.
     */
    private createRasterLayer(
        layerName: string,
        geotiff: FeatureCollection<Geometry | null>,
        property: string | RasterRgbBands,
        rgbRange?: RasterRgbRange,
    ) {
        const layerInfo: LayerInfo = {
            id: `${layerName}`,
            typeLayer: 'raster',
        };

        const layerRenderInfo: LayerRenderInfo = {
            opacity: 1.0,
            colormap: { config: this.defaultColorMap() },
            isColorMap: false,
            isClick: false,
            isSkip: false,
        };

        const layerMesh = TriangulatorRaster.buildMesh(geotiff, this.layerManager.origin);
        if (layerMesh[0].length === 0 || layerMesh[1].length === 0) {
            throw new Error(`Layer "${layerName}" was not created: invalid raster geometry.`);
        }

        const props = geotiff.features[0].properties;
        if (!props) {
            throw new Error(`Layer "${layerName}" was not created: GeoTIFF properties are missing.`);
        }

        const layerData: LayerData = {
            geometry: layerMesh[0],
            components: layerMesh[1],
            rasterResX: props.rasterResX,
            rasterResY: props.rasterResY,
        };

        this.createLayer(layerInfo, layerRenderInfo, layerData);
        try {
            this.updateRaster(layerName, { collection: geotiff, property, rgbRange });
        } catch (error) {
            this._layerManager.removeLayerById(layerName);
            throw error;
        }
    }

    /**
     * Creates a layer from the provided information.
     *
     * @param layerInfo Metadata describing the layer.
     * @param layerRenderInfo Initial render configuration.
     * @param layerData Triangulated geometry/components payload.
     * @returns Nothing. The layer pipeline is created when layer registration succeeds.
     * @throws If the layer id already exists or GPU pipeline creation fails.
     */
    private createLayer(layerInfo: LayerInfo, layerRenderInfo: LayerRenderInfo, layerData: LayerData) {
        const layer = this._layerManager.addLayer(layerInfo, layerRenderInfo, layerData);
        if (!layer) {
            throw new Error(`Layer "${layerInfo.id}" already exists.`);
        }
        try {
            layer.createPipeline(this._renderer);
        } catch (error) {
            this._layerManager.removeLayerById(layerInfo.id);
            layer.destroy();
            throw error;
        }
        // Every later data, render-state, highlight or skip change marks the layer dirty and requests a frame.
        layer.setChangeListener(() => this.requestRender());
        this.requestRender();
    }

    /**
     * Shows the credits of every visible tile layer, without repeats.
     */
    private refreshAttribution(): void {
        this._ui.setAttribution(mergeCredits([this._layerManager.visibleAttribution(), this._terrainCredits]));
    }

    /**
     * Returns the default color-map configuration used for newly created layers.
     *
     * @returns Default sequential red colormap with min/max numeric domain inference.
     */
    private defaultColorMap(): ColorMapConfig {
        return {
            interpolator: ColorMapInterpolator.SEQ_REDS,
            domainSpec: { type: ColorMapDomainStrategy.MIN_MAX },
        };
    }
}
