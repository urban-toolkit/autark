/**
 * @module AutkMap
 * Public entry point for the `@urban-toolkit/autk-map` package.
 *
 * This module re-exports the main `AutkMap` controller together with the
 * supporting map, color, geometry, style, event, and API types needed to load
 * data, configure rendering, and integrate with the rest of the package. It is
 * intended to provide a single import surface for consumers of the map API.
 */

/** Main map controller for rendering, interaction, and layer lifecycle. */
export { AutkMap } from './map';
export type { LensShape, LensOptions, LensState, LensChangeEvent, LensSnapshot } from './lens-geometry';

/** Default point radius and generic polyline width in local planar units. */
export { DEFAULT_POINT_SIZE, DEFAULT_LINE_WIDTH } from './types-layers';

/** WebGPU renderer used by the map controller. */
export { Renderer } from './renderer';

/** Ordered layer stack manager used by the map controller. */
export { LayerManager } from './layer-manager';

/** DOM-based UI controller used by the map controller. */
export { AutkMapUi } from './map-ui';

/** Runtime terrain debugging options accepted by `AutkMap.updateTerrainDebug`. */
export type { TerrainDebugOptions } from './renderer-terrain';

/** Parameter types for the main `AutkMap` loading and update APIs. */
export type {
    /** A rectangle `[minX, minY, maxX, maxY]` in the coordinates of the data given to the map. */
    MapBounds,
    /** Options for `AutkMap.fitBounds`. */
    FitBoundsOptions,
    MapOptions,
    MapSelectionDrawingOptions,
    MapUiConfig,
    SetViewParams,
    /** Geographic view returned by `AutkMap.getView`. */
    MapView,
    TooltipProvider,
    LoadTerrainParams,
    TerrainRasterSource,
    /** Parameters for loading a GeoJSON feature collection as a map layer. */
    LoadCollectionParams,
    /** Optional geometry-building configuration applied while loading a collection. */
    LoadCollectionConfig,
    /** Parameters for loading a prebuilt mesh directly into the map. */
    LoadMeshParams,
    /** Parameters for loading a tile basemap. */
    LoadTilesParams,
    /** Parameters for updating raster values and related raster color state. */
    UpdateRasterParams,
    /** Parameters for updating thematic values from a feature collection. */
    UpdateThematicParams,
    /** Parameters for patching a layer color-map configuration. */
    UpdateColorMapParams,
    /** Parameters for patching one or more layer render settings. */
    UpdateRenderInfoParams,
    /** Options for patching layer render settings. */
    UpdateRenderInfoOptions,
    /** Options for continuous or on-demand rendering with `draw()`. */
    MapDrawOptions,
} from './api';

/** Ready-made tile sources for `AutkMap.loadTiles`. Each provider sets its own terms of use. */
export { TILE_SOURCES, ESRI_OPEN_BASEMAP_STYLES, esriOpenBasemap } from './tile-source';
export type { EsriOpenBasemapStyle } from './tile-source';
export { wms, arcgisImage, arcgisMap } from './tile-services';
export type { WmsOptions, ArcgisImageOptions, ArcgisMapOptions } from './tile-services';

/** Ready-made elevation tile sources for `AutkMap.loadTerrain`. */
export { TERRAIN_TILE_SOURCES } from './terrain-tile-source';
export type { TerrainTileSource } from './terrain-tile-source';
export type { DemEncoding } from './dem-decode';
export type { TerrainMemory, TerrainTileStats, TerrainTiming } from './height-source-tiles';
export type { TimingSummary } from './terrain-timing';

/** Tile source and coordinate-system types used by `AutkMap.loadTiles`. */
export type { TileSource, ResolvedTileSource } from './tile-source';
export type { TileIndex } from './tile-index';

/** Numeric raster tiles, colored on the GPU, and a reader for Cloud Optimized GeoTIFFs. */
export { createCogTileSource } from './cog-tile-source';
export type { CogTileSource, CogTileSourceOptions } from './cog-tile-source';
export type { BandTileSource, RasterColorStyle, RasterTileBands } from './raster-bands';
export type { TileTheme } from './tile-theme';
export type { TileCredit, TileAttribution } from './attribution';

/** Statistics types returned by `AutkMap.getTileStats` and `AutkMap.renderStats`. */
export { TileLayer } from './layer-tiles';
export type { TileLayerOptions, TileLayerStats, TilePick } from './layer-tiles';
export type { TileSelectionOptions, TerrainImageryDetail } from './tile-selection';
export type { TileSelection } from './tile-set';
export type { TileStoreStats } from './tile-store';
export type { FrameStatsSnapshot } from './frame-stats';
/** A drawing tool over the map: polygons, rectangles and arrows, reported as longitude and latitude. */
export { RegionDrawer, RegionDrawerEvent } from './region-drawer';
export type { DrawTool, RegionDrawerOptions, RegionDrawerEvents } from './region-drawer';
/** Native overlay for editing named selections (regions and flow arrows) over `AutkMap`. */
export { SelectionOverlay } from './selection-overlay';
export type { SelectionTool } from './selection-overlay';

/** Layer state and configuration types exposed by the map API. */
export type {
    /** Static layer metadata. */
    LayerInfo,
    /** Layer color-map state. */
    LayerColormap,
    /** Layer rendering configuration. */
    LayerRenderInfo,
    /** Layer geometry and derived data payload. */
    LayerData,
    /** Layer thematic values and domain metadata. */
    LayerThematic,
} from './types-layers';

/** Types for drawing three raster bands as a true-color RGB image. */
export type { RasterRgbBands, RasterRgbRange } from './raster-rgb';

/** Abstract base class returned by layer lookup and picking APIs. */
export { Layer } from './layer';

/** Built-in map style presets and helpers. */
export { MapStyle } from './map-style';

/** Types for selecting and describing map style presets. */
export type { MapStylePresetId, MapStyleShape } from './map-style';

/** Map event enums and interaction status values. */
export { MapEvent, MouseStatus } from './types-events';

/** Typed event payloads emitted by the map event bus. */
export type {
    CameraEventData,
    CameraPhase,
    LayerVisibilityEventData,
    LensEventData,
    MapClickEventData,
    MapEventData,
    MapSelectionInput,
    MapEventRecord,
    MapPickGesture,
    NamedSelectionEventData,
} from './types-events';

export type { ElevationValidationOptions, ElevationValidationStats } from '@urban-toolkit/autk-core';

export type { MapControls } from './controls';
