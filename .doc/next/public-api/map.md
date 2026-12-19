# Map public API

[Report and counting rules](../10-PUBLIC-API.md) · [Entry point](../../../autk-map/src/index.ts) · [Package manifest](../../../autk-map/package.json)

`@urban-toolkit/autk-map` at `cc8304f7` exposes 18 runtime names and 60 type-only names.

## Classes

| Class | Declared methods | Source |
| --- | ---: | --- |
| [`AutkMap`](#autkmap) | 51 | [`map.ts`](../../../autk-map/src/map.ts) |
| [`AutkMapUi`](#autkmapui) | 13 | [`map-ui.ts`](../../../autk-map/src/map-ui.ts) |
| [`Layer`](#layer) | 12 | [`layer.ts`](../../../autk-map/src/layer.ts) |
| [`LayerManager`](#layermanager) | 9 | [`layer-manager.ts`](../../../autk-map/src/layer-manager.ts) |
| [`MapStyle`](#mapstyle) | 10 | [`map-style.ts`](../../../autk-map/src/map-style.ts) |
| [`RegionDrawer`](#regiondrawer) | 3 | [`region-drawer.ts`](../../../autk-map/src/region-drawer.ts) |
| [`Renderer`](#renderer) | 24 | [`renderer.ts`](../../../autk-map/src/renderer.ts) |
| [`SelectionOverlay`](#selectionoverlay) | 9 | [`selection-overlay.ts`](../../../autk-map/src/selection-overlay.ts) |
| [`TileLayer`](#tilelayer) | 6 | [`layer-tiles.ts`](../../../autk-map/src/layer-tiles.ts) |

### AutkMap

```typescript
class AutkMap {
    constructor(canvas: HTMLCanvasElement, options?: MapOptions);
    get workspaceCrs(): string;
    setView({ center, zoom, projection }: SetViewParams): void;
    emitCameraEvent(phase: CameraPhase, source: "pointer" | "api"): void;
    get camera(): Camera;
    get style(): MapStyle;
    get renderer(): Renderer;
    get layerManager(): LayerManager;
    get canvas(): HTMLCanvasElement;
    screenToLonLat(px: number, py: number): [
        number,
        number
    ] | null;
    lonLatToScreen(longitude: number, latitude: number): [
        number,
        number
    ] | null;
    get hasTerrain(): boolean;
    get ui(): AutkMapUi;
    get showUi(): boolean;
    get uiConfig(): Readonly<Required<MapUiConfig>>;
    updateUi(config: boolean | Partial<MapUiConfig>): void;
    get namedSelections(): readonly NamedSelection[];
    get activeNamedSelection(): NamedSelection | null;
    get selectionTool(): SelectionTool;
    setSelectionTool(tool: SelectionTool): void;
    createNamedSelection(name?: string, color?: string): NamedSelection;
    addNamedSelection(selection: NamedSelection, activate?: boolean): NamedSelection;
    setActiveNamedSelection(selection: NamedSelection | null): void;
    removeNamedSelection(selection: NamedSelection): boolean;
    undoNamedSelection(selection?: NamedSelection | null): boolean;
    handleSelectionPointerDown(event: PointerEvent): boolean;
    handleSelectionPointerMove(event: PointerEvent): boolean;
    handleSelectionPointerUp(event: PointerEvent): boolean;
    handleSelectionPointerCancel(event: PointerEvent): boolean;
    get events(): EventEmitter<MapEventRecord>;
    get activeClickLayer(): Layer | null;
    init(): Promise<void>;
    loadCollection(id: string, { collection, sourceCrs, type, property, loadConfig }: LoadCollectionParams): void;
    loadMesh(id: string, { geometry, components, thematic, type }: LoadMeshParams): void;
    loadTiles(id: string, { source, opacity, maxCachedTiles, zoomBias, maxTiles }: LoadTilesParams): void;
    getTileStats(id: string): TileLayerStats | null;
    get renderStats(): FrameStatsSnapshot;
    updateThematic(id: string, { collection, property }: UpdateThematicParams): void;
    updateRaster(id: string, { collection, property, transferFunction, rgbRange }: UpdateRasterParams): void;
    updateColorMap(id: string, { colorMap }: UpdateColorMapParams): void;
    get activeHoverLayer(): Layer | null;
    setTooltip(layerId: string, provider: TooltipProvider | null): void;
    get hoverSampleInterval(): number;
    get tracksHover(): boolean;
    getFeatureIndex(id: string): FeatureIndex;
    queueHover(x: number, y: number, clientX: number, clientY: number): void;
    resetHover(): void;
    setHover(id: string, selection: readonly AutkId[]): void;
    updateRenderInfo(id: string, params: UpdateRenderInfoParams | Partial<LayerRenderInfo>): void;
    removeLayer(id: string): void;
    setLayerOrder(ids: string[]): void;
    getLayerOrder(): string[];
    setSelection(id: string, selection: readonly AutkId[]): void;
    setSkipped(id: string, selection: readonly AutkId[]): void;
    setComponentSelection(id: string, components: readonly number[]): void;
    setSkippedComponents(id: string, components: readonly number[]): void;
    removeTerrain(): void;
    loadTerrain({ source, validation, levels, windowSize, zoomBias, maxCachedTiles, verticalScale, composeBudgetMs, overlaySize }: LoadTerrainParams): void;
    getTerrainValidationStats(): ElevationValidationStats | null;
    getTerrainTileStats(): TerrainTileStats | null;
    resetTerrainTileTiming(): void;
    updateTerrainDebug(options: Partial<TerrainDebugOptions>): void;
    resetCamera(): void;
    fitBounds(bounds?: MapBounds, options?: FitBoundsOptions): void;
    toggleTerrainOverlayBoundsDebug(): void;
    resize(): void;
    draw(options?: number | MapDrawOptions): void;
    requestRender(): void;
    requestPickingFrame(): void;
    onDestroy(listener: () => void): () => void;
    destroy(): void;
}
```

### AutkMapUi

```typescript
class AutkMapUi {
    constructor(map: AutkMap);
    get map(): AutkMap;
    set map(map: AutkMap);
    get activeLayer(): Layer | null;
    set activeLayer(layer: Layer | null);
    handleResize(): void;
    buildBranding(): void;
    setAttribution(credits: readonly (string | TileCredit)[]): void;
    changeActiveLayer(layer: Layer | null): void;
    buildUi(config?: Required<MapUiConfig>): void;
    applyConfig(config: Required<MapUiConfig>): void;
    setSelectionStatus(message: string | null): void;
    refreshSelectionUi(): void;
    destroy(): void;
    updatePerformance(fps: number, frameTimeMs: number): void;
    handleLayerRemoved(layerId: string): void;
    refreshLegend(layer: Layer | null): void;
    refreshLayerList(): void;
}
```

### Layer

```typescript
abstract class Layer {
    get pickingRevision(): number;
    constructor(layerInfo: LayerInfo, layerRenderInfo: LayerRenderInfo);
    get supportsPicking(): boolean;
    get supportsHighlight(): boolean;
    get supportsColorMap(): boolean;
    get layerInfo(): LayerInfo;
    get layerRenderInfo(): LayerRenderInfo;
    updateLayerInfo(info: Partial<LayerInfo>): void;
    updateLayerRenderInfo(info: Partial<LayerRenderInfo>): void;
    setChangeListener(listener: (() => void) | null): void;
    makeLayerDataDirty(): void;
    makeLayerRenderInfoDirty(): void;
    abstract createPipeline(renderer: Renderer): void;
    abstract renderPass(camera: Camera, passEncoder: GPURenderPassEncoder): void;
    prepareRender(_camera: Camera, _viewport?: readonly [
        number,
        number
    ]): void;
    renderPickingPass(_camera: Camera, _passEncoder?: GPURenderPassEncoder): void;
    setSelection(_ids: number[]): void;
    setSkipped(_ids: number[]): void;
    destroy(): void;
}
```

### LayerManager

```typescript
class LayerManager {
    get layers(): Layer[];
    get origin(): number[];
    get hasOrigin(): boolean;
    get bounds(): MapBounds | undefined;
    initializeOrigin(collection: FeatureCollection<Geometry | null>): void;
    resetOrigin(): void;
    clear(): void;
    addLayer(layerInfo: LayerInfo, layerRender: LayerRenderInfo, layerData: LayerData): Layer | null;
    addTileLayer(layerInfo: LayerInfo, layerRender: LayerRenderInfo, options: TileLayerOptions): TileLayer | null;
    setLayerOrder(ids: string[]): void;
    removeLayerById(layerId: string): void;
    searchByLayerId(layerId: string): Layer | null;
    visibleAttribution(): TileCredit[];
}
```

### MapStyle

```typescript
class MapStyle {
    constructor(style?: string);
    get currentStyle(): string;
    get availableStyles(): MapStylePresetId[];
    static get availableStyles(): MapStylePresetId[];
    getColor(type: string): ColorRGB;
    getInvalidValueColor(): ColorRGB;
    setChangeListener(listener: (() => void) | null): void;
    setPredefinedStyle(style: string): void;
    setCustomStyle(style: MapStyleShape): void;
    getHighlightColor(): ColorRGB;
    setHighlightColor(color: ColorHEX): void;
    getHoverColor(): ColorRGB;
    setHoverColor(color: ColorHEX): void;
    setInvalidValueColor(color: ColorHEX): void;
}
```

### RegionDrawer

```typescript
class RegionDrawer {
    readonly events: EventEmitter<RegionDrawerEvents>;
    constructor(map: AutkMap, host: HTMLElement, options?: RegionDrawerOptions);
    get tool(): DrawTool;
    setTool(tool: DrawTool): void;
    cancel(): boolean;
    destroy(): void;
}
```

### Renderer

```typescript
class Renderer {
    pickingPassVersion: number;
    constructor(canvas: HTMLCanvasElement, _style: MapStyle);
    get style(): MapStyle;
    get canvas(): HTMLCanvasElement;
    get cssWidth(): number;
    get cssHeight(): number;
    get pixelWidth(): number;
    get pixelHeight(): number;
    get overlayWidth(): number;
    get overlayHeight(): number;
    get terrainDepthTextureView(): GPUTextureView;
    get devicePixelRatio(): number;
    get canvasFormat(): GPUTextureFormat;
    get context(): GPUCanvasContext | null;
    get device(): GPUDevice;
    get frameBuffer(): GPURenderPassColorAttachment;
    get depthBuffer(): GPURenderPassDepthStencilAttachment;
    get commandEncoder(): GPUCommandEncoder;
    get sampleCount(): number;
    get pickingTexture(): GPUTexture;
    get pickingBuffer(): GPURenderPassColorAttachment;
    get pickingDepthBuffer(): GPURenderPassDepthStencilAttachment;
    get depthTextureView(): GPUTextureView;
    get overlayTextureView(): GPUTextureView;
    get overlayPickingTextureView(): GPUTextureView;
    init(): Promise<void>;
    initWebGPU(): Promise<boolean>;
    resize(cssWidth: number, cssHeight: number, devicePixelRatio?: number): void;
    configureContext(): void;
    configurePickingBuffer(): void;
    configureFrameBuffer(): void;
    configureDepthBuffer(): void;
    start(): void;
    beginMainRenderPass(): GPURenderPassEncoder;
    beginMainColorRenderPass(loadOp?: GPULoadOp): GPURenderPassEncoder;
    configureTerrainDepthTexture(width: number, height: number): boolean;
    beginTerrainDepthRenderPass(): GPURenderPassEncoder;
    configureOverlayTexture(width: number, height: number): boolean;
    beginOverlayRenderPass(clearColor?: GPUColor): GPURenderPassEncoder;
    beginOverlayPickingRenderPass(): GPURenderPassEncoder;
    finish(): void;
    startPickingRenderPass(): void;
    beginPickingRenderPass(depthLoadOp?: GPULoadOp): GPURenderPassEncoder;
    beginPickingDepthRenderPass(): GPURenderPassEncoder;
    reservePickingReadbackSlot(pickCount: number): number | null;
    enqueuePickingReadback(slotIndex: number, pickIndex: number, x: number, y: number): void;
    readPickingResults(slotIndex: number, pickCount: number): Promise<number[]>;
    destroy(): void;
    toPixelCoordinates(x: number, y: number): [
        number,
        number
    ];
}
```

### SelectionOverlay

```typescript
class SelectionOverlay {
    constructor(map: AutkMap, host: HTMLElement, callbacks?: MapSelectionDrawingOptions & {
        onStatus?: (message: string) => void;
        onToolChange?: (tool: SelectionTool) => void;
        onVisualChange?: () => void;
        previewColor?: () => string;
        createPopulatedSelection?: (populate: (selection: NamedSelection) => void) => NamedSelection;
    });
    get tool(): SelectionTool;
    getRegionVisualState(selection: NamedSelection, ring: Ring): SelectionRegionVisualState;
    setTool(tool: SelectionTool): void;
    scheduleRender(): void;
    render(): void;
    destroy(): void;
    handlePointerDown(event: PointerEvent): boolean;
    handlePointerMove(event: PointerEvent): boolean;
    handlePointerUp(event: PointerEvent): boolean;
    handlePointerCancel(event: PointerEvent): boolean;
}
```

### TileLayer

```typescript
class TileLayer extends Layer {
    constructor(layerInfo: LayerInfo, layerRenderInfo: LayerRenderInfo, options: TileLayerOptions, getOrigin: () => readonly number[] | undefined);
    get source(): ResolvedTileSource;
    get attribution(): readonly TileCredit[];
    get stats(): TileLayerStats;
    get pendingTiles(): number;
    get supportsColorMap(): boolean;
    createPipeline(renderer: Renderer): void;
    updateLayerRenderInfo(info: Partial<LayerRenderInfo>): void;
    prepareRender(camera: Camera, targetViewport?: readonly [
        number,
        number
    ], terrain?: TerrainImageryDetail): void;
    renderPass(camera: Camera, passEncoder: GPURenderPassEncoder): void;
    renderTerrainUnderlay(camera: Camera, passEncoder: GPURenderPassEncoder): void;
    destroy(): void;
}
```

## Functions

[`tile-source.ts`](../../../autk-map/src/tile-source.ts)

```typescript
function esriOpenBasemap(style: EsriOpenBasemapStyle, token: string): TileSource;
```

## Enums and constants

[`utils-layer.ts`](../../../autk-core/src/utils-layer.ts)

```typescript
const DEFAULT_LINE_WIDTH = 12;
```

[`region-drawer.ts`](../../../autk-map/src/region-drawer.ts)

```typescript
enum RegionDrawerEvent {
    REGION = "region",
    ARROW = "arrow"
}
```

[`terrain-tile-source.ts`](../../../autk-map/src/terrain-tile-source.ts)

```typescript
const TERRAIN_TILE_SOURCES: {
    readonly awsTerrarium: {
        readonly urlTemplate: "https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png";
        readonly encoding: "terrarium";
        readonly attribution: readonly [
            {
                readonly text: "Mapzen";
                readonly url: "https://github.com/tilezen/joerd/blob/master/docs/attribution.md";
            }
        ];
        readonly minZoom: 0;
        readonly maxZoom: 15;
        readonly tileSize: 256;
    };
};
```

[`tile-source.ts`](../../../autk-map/src/tile-source.ts)

```typescript
const ESRI_OPEN_BASEMAP_STYLES: readonly [
    "navigation",
    "navigation-dark",
    "light-gray",
    "dark-gray"
];
const TILE_SOURCES: {
    readonly esriWorldImagery: {
        readonly urlTemplate: "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}";
        readonly attribution: "Esri, Vantor, Earthstar Geographics, GIS User Community";
        readonly maxZoom: 19;
    };
    readonly esriWorldLightGray: {
        readonly urlTemplate: "https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Base/MapServer/tile/{z}/{y}/{x}";
        readonly attribution: "Tiles: Esri, HERE, Garmin, OpenStreetMap contributors, and the GIS User Community";
        readonly maxZoom: 16;
    };
    readonly openStreetMap: {
        readonly urlTemplate: "https://tile.openstreetmap.org/{z}/{x}/{y}.png";
        readonly attribution: {
            readonly text: "© OpenStreetMap";
            readonly url: "https://www.openstreetmap.org/copyright";
        };
        readonly maxZoom: 19;
    };
    readonly osmLight: {
        readonly theme: "light";
        readonly urlTemplate: "https://tile.openstreetmap.org/{z}/{x}/{y}.png";
        readonly attribution: {
            readonly text: "© OpenStreetMap";
            readonly url: "https://www.openstreetmap.org/copyright";
        };
        readonly maxZoom: 19;
    };
    readonly osmDark: {
        readonly theme: "dark";
        readonly urlTemplate: "https://tile.openstreetmap.org/{z}/{x}/{y}.png";
        readonly attribution: {
            readonly text: "© OpenStreetMap";
            readonly url: "https://www.openstreetmap.org/copyright";
        };
        readonly maxZoom: 19;
    };
};
```

[`types-events.ts`](../../../autk-map/src/types-events.ts)

```typescript
enum MapEvent {
    CLICK = "click",
    HOVER = "hover",
    NAMED_SELECTION = "namedSelection",
    CAMERA = "camera",
    LAYER_VISIBILITY = "layerVisibility"
}
enum MouseStatus {
    IDLE = "mouseIdle",
    DRAG = "mouseDrag"
}
```

[`types-layers.ts`](../../../autk-map/src/types-layers.ts)

```typescript
const DEFAULT_POINT_SIZE = 64;
```

## Type-only exports

Each link opens the source that defines the listed types.

| Source | Names |
| --- | --- |
| [`elevation-validation.ts`](../../../autk-core/src/elevation-validation.ts) | `ElevationValidationOptions`, `ElevationValidationStats` |
| [`api.ts`](../../../autk-map/src/api.ts) | `FitBoundsOptions`, `LoadCollectionConfig`, `LoadCollectionParams`, `LoadMeshParams`, `LoadTerrainParams`, `LoadTilesParams`, `MapBounds`, `MapDrawOptions`, `MapOptions`, `MapSelectionDrawingOptions`, `MapUiConfig`, `SetViewParams`, `TerrainRasterSource`, `TooltipProvider`, `UpdateColorMapParams`, `UpdateRasterParams`, `UpdateRenderInfoParams`, `UpdateThematicParams` |
| [`attribution.ts`](../../../autk-map/src/attribution.ts) | `TileAttribution`, `TileCredit` |
| [`dem-decode.ts`](../../../autk-map/src/dem-decode.ts) | `DemEncoding` |
| [`frame-stats.ts`](../../../autk-map/src/frame-stats.ts) | `FrameStatsSnapshot` |
| [`height-source-tiles.ts`](../../../autk-map/src/height-source-tiles.ts) | `TerrainMemory`, `TerrainTileStats`, `TerrainTiming` |
| [`layer-tiles.ts`](../../../autk-map/src/layer-tiles.ts) | `TileLayerOptions`, `TileLayerStats` |
| [`map-style.ts`](../../../autk-map/src/map-style.ts) | `MapStylePresetId`, `MapStyleShape` |
| [`raster-rgb.ts`](../../../autk-map/src/raster-rgb.ts) | `RasterRgbBands`, `RasterRgbRange` |
| [`region-drawer.ts`](../../../autk-map/src/region-drawer.ts) | `DrawTool`, `RegionDrawerEvents`, `RegionDrawerOptions` |
| [`renderer-terrain.ts`](../../../autk-map/src/renderer-terrain.ts) | `TerrainDebugOptions` |
| [`selection-overlay.ts`](../../../autk-map/src/selection-overlay.ts) | `SelectionTool` |
| [`terrain-tile-source.ts`](../../../autk-map/src/terrain-tile-source.ts) | `TerrainTileSource` |
| [`terrain-timing.ts`](../../../autk-map/src/terrain-timing.ts) | `TimingSummary` |
| [`tile-selection.ts`](../../../autk-map/src/tile-selection.ts) | `TerrainImageryDetail`, `TileSelectionOptions` |
| [`tile-source.ts`](../../../autk-map/src/tile-source.ts) | `EsriOpenBasemapStyle`, `ResolvedTileSource`, `TileSource` |
| [`tile-store.ts`](../../../autk-map/src/tile-store.ts) | `TileStoreStats` |
| [`tile-theme.ts`](../../../autk-map/src/tile-theme.ts) | `TileTheme` |
| [`types-events.ts`](../../../autk-map/src/types-events.ts) | `CameraEventData`, `CameraPhase`, `LayerVisibilityEventData`, `MapClickEventData`, `MapEventData`, `MapEventRecord`, `MapPickGesture`, `NamedSelectionEventData` |
| [`types-layers.ts`](../../../autk-map/src/types-layers.ts) | `LayerColormap`, `LayerData`, `LayerInfo`, `LayerRenderInfo`, `LayerThematic` |
