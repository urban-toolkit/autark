/**
 * @module AutkCore
 * Shared color, geometry, camera, event, and utility exports for Autark.
 *
 * This entry point re-exports the core building blocks used across the
 * workspace: colormap configuration and color primitives, transfer-function
 * helpers, geometry types and triangulators, camera and camera-motion
 * utilities, typed events, shared layer and buffer types, and general data
 * helpers.
 */

import buildingShader from './shaders/building-expansion.wgsl?raw';
import lineShader from './shaders/polyline-expansion.wgsl?raw';

/** Default projected coordinate system shared by database workspaces and map layers. */
export { DEFAULT_WORKSPACE_CRS } from './defaults';

/** Coordinate conversions shared by data ingestion, map navigation, imagery, and terrain. */
export {
    isSupportedCrs, EARTH_RADIUS, WEB_MERCATOR_MAX_LAT, WEB_MERCATOR_EXTENT,
    clampLatitude, latToMercatorY, mercatorYToLat, lonLatToCrs, crsToLonLat,
    registerCrs, resolveCrsDefinition, createCoordinateTransform, reprojectPosition, reprojectBounds, crsScaleAt, crsMetresPerUnit,
} from './crs';
export { reprojectFeatureCollection } from './reproject-geojson';

/** Colormap configuration, domain strategies, and color primitives. */
// ─── Color mapping ───────────────────────────────────────────────────────────

/** Strategy enum controlling how a colormap domain is derived from data. */
export { ColorMapDomainStrategy } from './types-colormap';
/** Interpolator identifiers for d3-scale-chromatic color schemes. */
export { ColorMapInterpolator } from './types-colormap';
/** Colormap engine: domain resolution, label generation, color sampling. */
export { ColorMap, DEFAULT_COLORMAP_RESOLUTION } from './colormap';

export type {
    /** Resolved (computed) domain values for numeric or categorical scales. */
    ResolvedDomain,
    /** Input specification describing how the colormap domain is derived. */
    ColorMapDomainSpec,
    /** Full colormap configuration combining interpolator and domain strategy. */
    ColorMapConfig,
    ColorMapOptions,
    StyleChange,
    CustomColorPalette,
} from './types-colormap';

export type {
    /** Two-point numeric domain used by sequential color interpolators. */
    SequentialDomain,
    /** Three-point numeric domain used by diverging color interpolators. */
    DivergingDomain,
    /** Ordered set of category labels used by categorical color schemes. */
    CategoricalDomain,
    /** Color scale accepted by `ColorMap` static methods (interpolator or custom palette). */
    ColorScale,
    /** Resolved sampling domain accepted by `ColorMap` static methods. */
    SamplingDomain,
} from './colormap';

/** Hex, RGBA, and texture-ready color representations. */
// ─── Color primitives ────────────────────────────────────────────────────────

export type {
    /** Hex color string, e.g. `#ff5733`. */
    ColorHEX,
    /** RGBA color with byte components and normalized alpha. */
    ColorRGB,
    /** Flat RGBA texture array suitable for upload to GPU-backed textures. */
    ColorTEX,
} from './types-colormap';

/** Scalar-to-opacity transfer-function helpers used by raster rendering. */
// ─── Raster / transfer function ──────────────────────────────────────────────

export {
    /** Default transfer-function configuration for scalar-to-opacity mapping. */
    DEFAULT_TRANSFER_FUNCTION,
    /** Precomputes min/max and opacity parameters for efficient alpha evaluation. */
    buildTransferContext,
    /** Maps a scalar value to an 8-bit alpha channel using a transfer context. */
    computeAlphaByte,
} from './transfer-function';

export type {
    /** Transfer-function options controlling how scalar values map to opacity. */
    TransferFunction,
    /** Derived transfer-function state used during per-value alpha evaluation. */
    TransferContext,
    /** Fully resolved transfer-function config with defaults applied. */
    RequiredTransferFunction,
} from './transfer-function';

/** Shared geometry buffer and component types for generated meshes. */
// ─── Geometry / mesh ─────────────────────────────────────────────────────────

export type {
    /** Mesh geometry buffers for a rendered layer fragment. */
    LayerGeometry,
    /** Aggregate counts describing one triangulated layer component. */
    LayerComponent,
    /** Border geometry buffers for stroked or outlined layers. */
    LayerBorder,
    /** Aggregate counts describing one triangulated border component. */
    LayerBorderComponent,
} from './types-mesh';

/** Feature triangulators for points, lines, polygons, buildings, and raster grids. */
// ─── Triangulators ───────────────────────────────────────────────────────────

/** Triangulate sampled terrain while preserving the surface boundary and holes. */
export { buildTerrainSurface } from './terrain-surface';
export type { TerrainSurfaceGeometry, TerrainSurfaceMesh } from './terrain-surface';
export { TriangulatorPoints }    from './triangulator-points';
/** Model-space building elevation transform shared by display, picking and visibility. */
export const buildingExpansionWGSL: string = buildingShader;
/** Canonical line expansion for all GPU consumers. */
export const polylineExpansionWGSL: string = lineShader;
export { PolylineBuilder } from './polyline-builder';
export type { PolylineData } from './polyline-builder';
export type { PointInstancesData } from './triangulator-points';
/** Triangulates polyline features into stroked mesh geometry. */
export { TriangulatorPolylines } from './triangulator-polylines';
/** Triangulates polygon features into filled mesh geometry. */
export { TriangulatorPolygons }  from './triangulator-polygons';
/** Triangulates OSM-style building features into extruded 3D meshes. */
export { TriangulatorBuildings } from './triangulator-buildings';
/** Normalizes building parts without changing their original geometries. */
export { isBuildingCandidate, normalizeBuildingFeature, resolveBuildingParts } from './building-feature';
export type { BuildingPartProperties, BuildingWall } from './building-feature';
/** Triangulates simplified building shells and emits procedural window layouts. */
export { TriangulatorBuildingWithWindows } from './triangulator-windows';

export type {
    /** Describes one generated procedural window instance on a building facade. */
    BuildingWindowLayoutEntry,
    /** Generated window point collection plus detailed per-window layout metadata. */
    BuildingWindowLayoutResult,
} from './triangulator-windows';
/** Triangulates raster cells into renderable grid geometry. */
export { TriangulatorRaster }    from './triangulator-raster';
/** Builds terrain heightfields from raster feature collections. */
export { heightfieldFromRaster } from './heightfield';
export type { Heightfield } from './heightfield';

/** Camera primitives and motion utilities for map navigation. */
// ─── Camera ──────────────────────────────────────────────────────────────────

/** Interactive 3-DOF map camera with view and projection matrix management. */
export { Camera } from './camera';
export type {
    /** Initial camera position and orientation parameters. */
    CameraData,
    /** Perspective or orthographic projection of a camera. */
    CameraProjection,
    /** Serializable camera pose, projection, and framing. */
    CameraState,
    /** One-shot parameters for constructing a view-projection matrix. */
    ViewProjectionParams,
} from './camera';

/** Sequential camera motion builder for smooth view transitions. */
export { CameraMotion } from './camera-motion';

/** Typed event emitter helpers shared across interaction and rendering layers. */
// ─── Events ──────────────────────────────────────────────────────────────────

/** Lightweight typed event emitter used across interaction and rendering layers. */
export { EventEmitter } from './event-emitter';
export type {
    /** Listener callback invoked with a typed event payload. */
    EventListener,
    /** Shared selection payload used across interaction events. */
    SelectionData,
} from './event-emitter';

/** Layer, geometry, and typed-array types shared across packages. */
// ─── Shared types ────────────────────────────────────────────────────────────

export type {
    /** Geographic bounding box with named coordinate fields. */
    BoundingBox,
    /** Shared layer geometry kind identifier used across rendering modules. */
    LayerType,
} from './types-layer';

/** OSM base layer types in fixed bottom-up render order. */
export { OSM_BASE_LAYER_ORDER } from './types-layer';

/** All `LayerType` values as a readonly array. */
export { LAYER_TYPE_VALUES } from './types-layer';

export type {
    /** Supported TypedArray views for binary data buffers. */
    TypedArray,
    /** Constructors for supported TypedArray views. */
    TypedArrayConstructor,
} from './types-buffer';

/** Computes connected components of intersecting GeoJSON geometries. */
export { computeIntersectingClusterIds } from './utils-geojson';

/** General-purpose GeoJSON, layer, and path utilities. */
// ─── Utilities ───────────────────────────────────────────────────────────────

/** Resolves a dot-path accessor against an object (e.g. `"properties.area"`). */
export { valueAtPath } from './utils-data';
/** Returns `true` if the value can be coerced to a finite number. */
export { isNumericLike } from './utils-data';
/** Computes the central origin of a GeoJSON FeatureCollection. */
export { computeOrigin } from './utils-geojson';
/** Computes a geometry-aware centroid for a GeoJSON geometry. */
export { computeGeometryCentroid } from './utils-geojson';
/** Computes the bounding box of a GeoJSON collection or geometry. */
export { computeBoundingBox } from './utils-geojson';
/** Geometry bounds with declared collection bbox fallback for geometry-less rasters. */
export { resolveCollectionBounds } from './utils-geojson';
/** Type guard that checks whether a value is a GeoJSON FeatureCollection. */
export { isFeatureCollection } from './utils-geojson';
/** Returns true when a string matches a shared layer type. */
export type { VectorLayerType } from './utils-layer';
export { isLayerType } from './utils-layer';
/** Maps a GeoJSON geometry type to the shared layer taxonomy. */
export { DEFAULT_LINE_WIDTH, assertVectorLayerType, validateGeometry, resolveRenderLayerType, inferCollectionLayerType, inferGeometryFamily, mapGeometryTypeToLayerType } from './utils-layer';
/** Builds a closed planar offset polygon from a local-space polyline. */
export { offsetPolyline } from './utils-geometry';

/** Returns the smallest power of two greater than or equal to the input, with a minimum of one. */
export { nextPowerOfTwo, clamp, bilerp } from './utils-math';

export { resolveElevationValidation, isPotentialElevationOutlier, assessElevationSample, replaceElevationOutlier, replaceElevationDiscontinuity, validateElevationGrid } from './elevation-validation';
export type { ElevationValidationOptions, ElevationValidationStats, ResolvedElevationValidation, ElevationAssessment } from './elevation-validation';

// ─── Named selections ───────────────────────────────────────────────────────

/** Named, colored sets of places (map features or drawn regions) and flows between them. */
export { NamedSelection, SelectionEvent, placeKey, samePlace, ringKey, pointInRing, pointInGeometry } from './selection';
export type { LonLat, Ring, Place, Flow, NamedSelectionEvents } from './selection';

export { allocateFeatureId, ensureAutkIds, isAutkId, getFeature, getFeatures, getFeatureIds, indexFeatures, type IdentifiedFeature, type IdentifiedCollection, reserveAutkIds, validateSuppliedAutkIds } from './feature-identity';
export type { AutkId } from './feature-identity';
export { parseFilter, evaluateFilter } from './predicate';
export type { Filter, ParsedFilter } from './predicate';

export { applyCollectionChanges } from './collection-changes';
export type { PropertyEdit, ChangeSummary } from './collection-changes';
