import type { AutkId } from '@urban-toolkit/autk-core';
/**
 * @module AutkMapApi
 * Parameter interfaces for loading and updating map layers.
 *
 * This module defines the public request shapes used by `AutkMap` layer APIs.
 * The interfaces describe how GeoJSON collections, prebuilt mesh data, raster
 * payloads, thematic mappings, color-map patches, and render-state updates are
 * passed into the map so layer creation and incremental updates can be applied
 * consistently.
 */

import type { LonLat, Ring } from '@urban-toolkit/autk-core';
import type { TileSource } from './tile-source';
import type { BandTileSource, RasterColorStyle } from './raster-bands';
import type { TerrainTileSource } from './terrain-tile-source';
import {
    FeatureCollection,
    Geometry,
} from 'geojson';

import type {
    ElevationValidationOptions,
    CameraProjection,
    ColorMapOptions,
    TransferFunction,
    LayerComponent,
    LayerGeometry,
    LayerType,
} from '@urban-toolkit/autk-core';

import type { 
    LayerRenderInfo, 
    LayerThematic 
} from './types-layers';

import type { RasterRgbBands, RasterRgbRange } from './raster-rgb';

/** Per-element visibility settings for floating map UI controls. */
export interface MapUiConfig {
    /** Layer hamburger toggle button and layer-control submenu. */
    menu?: boolean;
    /** Thematic colormap legend panel. */
    legend?: boolean;
    /** Native region (polygon/rectangle) selection editor toolbar (hidden by default). */
    selection?: boolean;
    /** Flow-arrow relation tool inside the selection toolbar (defaults to `selection` when omitted). */
    selectionFlow?: boolean;
}

/** Optional app handlers for completed gestures from the native selection tools. */
export interface MapSelectionDrawingOptions {
    /** Receives a closed WGS84 polygon or rectangle. The app owns validation and selection updates. */
    onRegion?: (ring: Ring) => void;
    /** Receives the endpoints of a flow in WGS84. The app owns endpoint lookup and selection updates. */
    onArrow?: (from: LonLat, to: LonLat) => void;
}

/** Construction options for a map instance. */
export interface MapOptions {
    /** Workspace CRS understood by Proj4js; defaults to the same EPSG:3395 CRS as AutkDb. */
    crs?: string;
    /** Default centroid orbit, or opt-in two-finger twist (which combines with pinch) and parallel vertical pitch. */
    touchOrbit?: 'centroid' | 'twist' | 'off';
    /** Fixed color for automatically created selections and drawing previews; omitted uses the selection palette. */
    selectionColor?: string;
    /**
     * Defaults to double-click. Use 'tap-or-double-click' for a single touch tap
     * and a mouse or pen double-click. 'both' reports the gesture and hit on each pick.
     */
    pickOn?: 'click' | 'double-click' | 'both' | 'tap-or-double-click';
    /** Supply app-specific behavior for drawing gestures while retaining the native toolbar. */
    selectionDrawing?: MapSelectionDrawingOptions;
    /**
     * Floating UI controls to display.
     * - `true` (default): shows `{ menu: true, legend: true, selection: false }`.
     * - `false`: hides all optional controls (the credit strip always remains).
     * - `MapUiConfig`: enables only keys explicitly set to `true` (omitted keys default to `false`).
     */
    showUi?: boolean | MapUiConfig;
    /** Mount the enabled legend in an application layout instead of over the canvas. */
    legendContainer?: HTMLElement;
}

/** Returns optional pointer tooltip content for a session feature ID in the target layer. */
export type TooltipProvider = (id: AutkId) => string | HTMLElement | null;

/** Geographic navigation independent of imagery, vectors, and elevation sources. */
export interface SetViewParams {
    /** WGS84 center in named latitude/longitude degrees, regardless of workspace CRS. */
    center: { latitude: number; longitude: number };
    /** Web Mercator zoom using a 256-pixel reference tile; defaults to 12. */
    zoom?: number;
    /** Compass direction the view faces, in degrees clockwise from north. Defaults to 0. */
    bearing?: number;
    /** Tilt from straight down, in degrees from 0 up to, but not including, 90. Defaults to 0. */
    pitch?: number;
    /** Projection for the new view. Omit to keep the persistent projection. */
    projection?: CameraProjection;
}

/** A geographic view returned by `AutkMap.getView`; pass it to `setView` or `flyTo` to return to it. */
export type MapView = Required<Omit<SetViewParams, 'projection'>>;

/** A normalized raster elevation collection, including its band property. */
export interface TerrainRasterSource {
    collection: FeatureCollection<Geometry | null>;
    property: string;
}

/**
 * A rectangle `[minX, minY, maxX, maxY]` in the map's workspace CRS (meters by default, as for data from `AutkDb`),
 * not relative to the map origin. A collection loaded with `sourceCrs` is reprojected, so its bounds are also in
 * the workspace CRS: convert longitude/latitude bounds with `reprojectBounds()` from autk-core.
 */
export type MapBounds = [minX: number, minY: number, maxX: number, maxY: number];

/** Options for {@link AutkMap.fitBounds}. */
export interface FitBoundsOptions {
    /**
     * Height above the ground, in workspace units, at which the rectangle fits the view, such as the tallest roof of
     * a buildings layer. Defaults to 0.
     */
    height?: number;
}

/**
 * Parameters for loading a feature collection as a map layer.
 *
 * When `type` is omitted, the map may infer a vector layer type from the
 * collection's non-null geometries. Mixed-geometry collections require an
 * explicit `type`. Pass `type: 'raster'` together with `property` to load a
 * GeoTIFF-derived raster layer.
 *
 * For vector layers, `property` is optional and is used to initialize thematic
 * mapping immediately after the layer is created. For raster layers, `property`
 * selects the band array stored on the raster feature properties (for example
 * `band_1`).
 */
export interface LoadCollectionConfig {
    /**
     * Optional flag to preserve buildings that lack valid height metadata.
     */
    buildingsZeroHeight?: boolean;
    /**
     * Band values that map to 0 and 255 when a raster layer is drawn as an RGB
     * image (`property` given as three bands). Defaults to `[0, 255]` for 8-bit
     * imagery and to the smallest and largest channel value of complete, finite RGB pixels otherwise.
     * Use `[0, 1]` explicitly for normalized floating-point imagery.
     */
    rgbRange?: RasterRgbRange;
}

export interface LoadCollectionParams {
    /**
     * Source feature collection to load.
     *
     * Raster-derived collections may contain `null` geometries because values
     * are provided as flat band arrays on the feature properties rather than as
     * per-cell vector geometries.
     */
    collection: FeatureCollection<Geometry | null>;
    /**
     * CRS of input vector coordinates; defaults to the map's workspace CRS (no conversion).
     * Accepts Proj4js names registered through autk-core's registerCrs(), PROJ strings, or WKT.
     * EPSG:4326 uses [longitude, latitude]. Geometry and bounds are converted without mutating input.
     * Normalized raster collections must already use the workspace CRS.
     * Building tags use meters. Extrusion converts them to projected workspace units.
     * Explicit Z coordinates in input positions are preserved.
     */
    sourceCrs?: string;
    /**
     * Optional explicit layer type override.
     *
     * Provide this when geometry-based inference is ambiguous, such as for
     * mixed-geometry collections, or when the intended semantic layer type
     * should not be derived automatically.
     */
    type?: LayerType | null;
    /**
     * Optional geometry-building configuration applied while loading.
     */
    loadConfig?: LoadCollectionConfig;
    /**
     * Property accessor used to derive layer values.
     *
     * Use a dot-path string accessor such as `properties.shape_area`.
     *
     * For vector layers, the path is resolved from each feature and is applied
     * immediately as the initial thematic mapping when provided.
     *
     * For raster layers, the path is resolved from the feature properties and
     * must point to a flat band array such as `band_1`, which is drawn through
     * the layer color map. Pass three paths, such as
     * `['band_1', 'band_2', 'band_3']`, to draw the bands as a true-color RGB
     * image instead. The color map does not apply to an RGB raster.
     */
    property?: string | RasterRgbBands;
}

/**
 * Parameters for loading a prebuilt triangle mesh directly.
 *
 * Mesh inputs bypass GeoJSON triangulation and are added as already-prepared
 * geometry. The geometry, components, and optional thematic values are expected
 * to remain aligned by index so rendering, picking, and color mapping refer to
 * the same logical mesh parts.
 */
export interface LoadMeshParams {
    /**
     * Mesh geometry in map-local coordinates.
     *
     * Coordinates must already be expressed relative to the map's current
     * shared origin.
     */
    geometry: LayerGeometry[];
    /**
     * Per-component metadata aligned with `geometry`.
     *
     * Component ordering is used for picking and for associating thematic data
     * with rendered mesh parts.
     */
    components: LayerComponent[];
    /**
     * Optional thematic values aligned one-to-one with `components`.
     *
     * When provided, each thematic entry should correspond to the component at
     * the same index.
     */
    thematic?: LayerThematic[];
    /**
     * Mesh render type.
     *
     * Currently only `'buildings'` is supported by the map mesh-loading API.
     */
    type?: 'buildings';
}

/**
 * Parameters for updating a raster layer's values.
 *
 * Raster updates replace the value source for an existing raster layer. The
 * `property` accessor is resolved from `collection.features[0].properties` and
 * must point to a flat band array such as `band_1`, or be three such accessors
 * to draw the bands as a true-color RGB image.
 */
export interface UpdateRasterParams {
    /**
     * GeoTIFF-derived feature collection containing raster payload data.
     */
    collection: FeatureCollection<Geometry | null>;
    /**
     * Dot-path accessor for the flat raster band array on feature properties.
     *
     * Pass three accessors in red, green, blue order, such as
     * `['band_1', 'band_2', 'band_3']`, to draw them as a true-color RGB image.
     * Each band must match the existing layer's width times height; updates do not resize the grid.
     * The bands must have the same length, and the color map and
     * `transferFunction` do not apply.
     */
    property: string | RasterRgbBands;
    /**
     * Optional transfer function used to derive raster opacity from values.
     * Ignored for an RGB raster.
     */
    transferFunction?: TransferFunction;
    /**
     * Band values that map to 0 and 255 for an RGB raster. Defaults to
     * `[0, 255]` for 8-bit imagery and to the smallest and largest channel value of complete, finite pixels
     * otherwise, so reflectance data may need an explicit range such as
     * `[0, 3000]` to look right. Use `[0, 1]` explicitly for normalized imagery.
     */
    rgbRange?: RasterRgbRange;
}

/**
 * Parameters for loading a tile basemap with {@link AutkMap.loadTiles}.
 *
 * Tiles are web map tiles in the Web Mercator (EPSG:3857) grid, fetched as the
 * camera moves and drawn below other layers by default.
 */
export interface LoadTilesParams {
    /**
     * Use a preset from `TILE_SOURCES`, a service factory (`wms`, `arcgisImage`,
     * `arcgisMap` or `esriOpenBasemap`), or a custom template. The attribution is required and is shown on the map, as
     * text or, where the source gives a URL, as a link; the caller is
     * responsible for following the provider's terms of use.
     *
     * A `BandTileSource`, such as one from `createCogTileSource`, supplies
     * numeric bands. Set a `colorStyle` or call `updateColorMap` before drawing.
     */
    source: TileSource | BandTileSource;
    /** Band and colors to draw a `BandTileSource` with. Change it with {@link AutkMap.setRasterColorStyle}. */
    colorStyle?: RasterColorStyle;
    /** Numeric tile texture budget in bytes, per layer. Defaults to 256 MiB. */
    maxCacheBytes?: number;
    /** Layer opacity from 0 to 1. Defaults to 1. */
    opacity?: number;
    /** Positive safe integer soft cache limit. Defaults to 256. Invalid values are rejected. */
    maxCachedTiles?: number;
    /**
     * Adjusts the zoom chosen for the view. Positive values favor sharper tiles
     * and more requests; negative values favor fewer requests.
     * Defaults to 0.
     */
    zoomBias?: number;
    /**
     * Positive safe integer cap on selected tiles; ancestor preloads add requests.
     * Tilted flat views prioritize foreground detail within this budget. If even the
     * source's lowest zoom exceeds the cap, only the nearest tiles are selected. Defaults to 64.
     */
    maxTiles?: number;
    /**
     * Zoom whose tiles people select, an integer from 0 to 30, when `isClick` or `isHover` is on for the layer.
     * A pick on a larger tile takes every tile of this zoom inside it, and a pick on a smaller one takes the tile
     * around it. Defaults to the source's finest zoom. Invalid values are rejected.
     */
    pickZoom?: number;
}

/**
 * Parameters for loading elevation tiles or a normalized terrain raster.
 * The workspace CRS comes from the map constructor and must be metre-based.
 */
export interface LoadTerrainParams {
    /** Conservative, region-independent elevation validation. Enabled by default; false preserves raw heights. */
    validation?: false | ElevationValidationOptions;
    /**
     * Elevation tile descriptor or normalized raster and band property. Tile attribution
     * is shown on the map; the caller is responsible for following the provider's terms.
     */
    source: TerrainTileSource | TerrainRasterSource;
    /**
     * Nested windows of height samples around the view, finest first; each covers
     * twice the area of the one before. Fewer are used when the source has too few
     * zoom levels. Defaults to 6, at most 8.
     */
    levels?: number;
    /** Samples along each window edge, an even number. Defaults to 512. */
    windowSize?: number;
    /**
     * Added to the finest zoom (14, or the source's `maxZoom` when lower).
     * Negative values give coarser terrain and fewer requests. Defaults to 0.
     */
    zoomBias?: number;
    /** Elevation tiles kept in memory. Defaults to 128. */
    maxCachedTiles?: number;
    /**
     * Terrain exaggeration applied after converting meters to projected workspace units.
     * Defaults to 1. Building extrusion has its own independent buildingHeightScale.
     * Neither scale automatically compensates for horizontal projection distortion.
     */
    verticalScale?: number;
    /** Milliseconds of terrain composition per frame before the rest waits for the next frame (default 4; `Infinity` for no limit). */
    composeBudgetMs?: number;
    /**
     * Largest edge in pixels, from 64 to 4096, of the overlay that drapes layers on the terrain. A frame draws only as
     * much of it as the canvas can show. Defaults to 2048 for tiles and 4096 for raster terrain.
     */
    overlaySize?: number;
}

/**
 * Parameters for updating a layer's thematic (color-mapped) values.
 *
 * The supplied collection is used to recompute thematic values for an existing
 * layer. Correct alignment depends on how the target layer matches source data,
 * so callers should preserve stable feature ordering or identifiers when
 * preparing update collections.
 */
export interface UpdateThematicParams {
    /**
     * Source feature collection used to derive thematic values.
     *
     * Prefer the original loaded feature collection, or one with stable
     * matching `feature.id` values, so thematic values align correctly to the
     * rendered components.
     */
    collection: FeatureCollection<Geometry | null>;
    /**
     * Dot-path accessor resolved from each item in the collection.
     */
    property: string;
}

/**
 * Parameters for patching a layer's color-map configuration.
 *
 * The provided object is treated as a partial patch and merged into the layer's
 * existing color-map state rather than replacing the full configuration.
 */
export interface UpdateColorMapParams {
    /**
     * Partial color-map patch merged with the existing layer color-map state.
     */
    colorMap: ColorMapOptions;
}

/**
 * Parameters for updating one or more render properties of a layer.
 *
 * Use this to patch render-state fields such as visibility, opacity, picking,
 * or other supported layer render flags without rebuilding the layer.
 */
export interface UpdateRenderInfoParams {
    /**
     * Partial render-state patch applied to the target layer.
     */
    renderInfo: Partial<LayerRenderInfo>;
}

/** Options for {@link AutkMap.updateRenderInfo}. */
export interface UpdateRenderInfoOptions {
    /**
     * Leaves highlighted what a change of `isClick` clears otherwise: the features of the layer that gives Click up to
     * this one, or this layer's own when it gives Click up itself. Defaults to false.
     */
    keepSelection?: boolean;
}

/**
 * Options for starting map rendering with `AutkMap.draw`.
 *
 * By default the map draws once and then only when something changes.
 * Set `onDemand: false` or provide `fps` to use a continuous loop.
 */
export interface MapDrawOptions {
    /**
     * Target frames per second of the continuous loop (default `60`).
     *
     * Pass `0` to render as fast as possible. Ignored when `onDemand` is `true`.
     */
    fps?: number;
    /**
     * Draws only when the picture changes (default `true` unless `fps` is provided).
     *
     * The map then requests a frame itself after every change it can observe:
     * camera navigation and resizing, layer loads, updates and removals, style
     * changes, picking and terrain changes. Changes made in the same frame are
     * drawn once. Direct mutations require `AutkMap.requestRender()` and,
     * for cached uniforms or CPU buffers, the corresponding layer dirty mark.
     */
    onDemand?: boolean;
}
