/**
 * @module AutkMapLayerTypes
 * Shared layer metadata and render payload types for `@urban-toolkit/autk-map`.
 *
 * This module groups the data shapes passed between layer loaders, render
 * controllers, and GPU-backed layer implementations. It describes the static
 * layer identity used to order the stack, the mutable render and colormap
 * state, and the render-ready geometry, border, raster, and thematic payloads
 * consumed by the different layer pipelines.
 */

import type {
    ColorMapConfig,
    ColorRGB,
    ResolvedDomain,
    LayerBorder,
    LayerBorderComponent,
    LayerComponent,
    LayerGeometry,
    LayerType,
} from '@urban-toolkit/autk-core';
import type { MapPickGesture } from './types-events';

/** Default point radius in local planar units. */
export const DEFAULT_POINT_SIZE = 64;

/** Default full width of generic polylines in local planar units. */
export { DEFAULT_LINE_WIDTH } from '@urban-toolkit/autk-core';

/** Static metadata used to identify and order a layer in the map stack. */
export interface LayerInfo {
    /** Stable layer identifier used for lookup and updates. */
    id: string;
    /** Semantic layer type and geometry family handled by the layer. */
    typeLayer: LayerType;
}

/** Runtime colormap state associated with a layer. */
export interface LayerColormap {
    /** User colormap configuration used for thematic styling. */
    config: ColorMapConfig;
    /** Domain resolved from the current thematic or raster data, if available. */
    computedDomain?: ResolvedDomain;
    /** Legend labels derived from the resolved domain, if available. */
    computedLabels?: string[];
}

/** Mutable render state associated with a layer. */
export interface LayerRenderInfo {
    /** Point radius in local planar units. Defaults to DEFAULT_POINT_SIZE (64); camera transforms provide all zoom scaling. */
    pointSize?: number;
    /** Full polyline/road width in local planar units. Defaults to DEFAULT_LINE_WIDTH (12) for polylines; overrides road category widths when set. */
    polylinesWidth?: number;
    /** Positive model Z multiplier for buildings, including bases and roofs. Defaults to 1. */
    buildingHeightScale?: number;
    /** Default full widths per component, used for OSM road styling when polylinesWidth is omitted. */
    polylinesWidthByComponent?: Float32Array;
    /** Optional fixed layer color used when thematic color mapping is disabled. */
    color?: ColorRGB;
    /** Optional fixed border/outline color used by layers with a border pass. */
    strokeColor?: ColorRGB;
    /** Draws polygon interiors unless false. Borders and picking are configured separately. */
    showFill?: boolean;
    /** Draws available polygon borders unless false. Can be toggled through updateRenderInfo without rebuilding geometry. */
    showBorders?: boolean;
    /** Uses the border for hover and selection colors on `polygons` layers. Defaults to fill highlighting. */
    highlightBorder?: boolean;
    /** Width of hover and selection borders in CSS pixels when highlightBorder is enabled. Defaults to 3. */
    highlightBorderWidth?: number;
    /**
     * Layer opacity in the range `[0, 1]`. A highlighted area keeps it, but never drops below 0.5, so it stands out on a
     * faint layer and the ground still shows through. Highlighted lines, points and buildings are opaque.
     */
    opacity: number;
    /** Enables thematic color interpolation when `true`. */
    isColorMap?: boolean;
    /** Skips rendering work for this layer when `true`. */
    isSkip?: boolean;
    /** Draws and picks this layer only inside the map's lens (`AutkMap.setLens`), and nowhere while the map has none. Buildings require an explicit lensMode. */
    isLens?: boolean;
    /** Name of the workspace lens. Use null to detach the layer. */
    lensId?: string | null;
    /** Vertical clipping or whole buildings. Required for buildings. */
    lensMode?: 'clip' | 'feature';
    /** Footprint rule for whole buildings. */
    lensCriterion?: 'intersects' | 'centroid' | 'contains';
    /** Enables click and double-click picking for this layer when `true`. Only one layer is the click layer. */
    isClick?: boolean;
    /** Enables pointer hover for this layer when `true`. Only one layer is the hover layer. */
    isHover?: boolean;
    /** Current colormap configuration and derived runtime domain or label state. */
    colormap: LayerColormap;
    /** Pending canvas-relative pick coordinates `[x, y]` in CSS pixels, if any. */
    pickedComps?: number[];
    /** Gesture associated with the pending pick when both gestures are enabled. */
    pickGesture?: MapPickGesture;
}

/** Render-ready layer payload produced by loaders and triangulation steps. */
export interface LayerData {
    /** Geometry buffers for the layer primitives. */
    geometry: LayerGeometry[];
    /** Transfer a single, already merged and rebased geometry buffer pair to the layer. */
    packed?: boolean;
    /** Per-primitive component metadata aligned with `geometry`. */
    components: LayerComponent[];
    /** Optional border geometry for outlined 2D triangle layers. */
    border?: LayerBorder[];
    /** Cumulative border-component metadata aligned with `border`. */
    borderComponents?: LayerBorderComponent[];
    /** Packed point-instance centers `[x, y, ...]` for instanced point rendering. */
    pointInstances?: Float32Array;
    /** Number of point instances stored in `pointInstances`. */
    pointInstanceCount?: number;
    /** Width-independent polyline adjacency: previous and next XY per node, plus four trim factors for roads. */
    polylineAttributes?: Float32Array;
    /** Raster grid width in cells, for raster layers only. */
    rasterResX?: number;
    /** Raster grid height in cells, for raster layers only. */
    rasterResY?: number;
    /** Raster scalar values, for raster layers only. */
    raster?: Float32Array;
    /** Per-component or per-cell thematic values used for color mapping. */
    thematic?: LayerThematic[];
}

/** Numeric thematic payload associated with a layer. */
export interface LayerThematic {
    /** Scalar value aligned with one rendered component or raster cell. */
    value: number;
    /** Numeric validity flag propagated with the thematic value. */
    valid: number;
}
