import type { AutkId, IdentifiedCollection } from '@urban-toolkit/autk-core';
/**
 * @module AutkComputeRender
 * Types for GPU draw payloads used by the compute-backed render pipeline.
 *
 * This module defines the GPU buffer bundle consumed by the render pipeline.
 */

/// <reference types="@webgpu/types" />

import type { FeatureCollection, Geometry } from 'geojson';
import type { LayerType, LayerGeometry, PolylineData, LayerComponent } from '@urban-toolkit/autk-core';
import type { CameraSample } from './viewpoint';

/**
 * GPU-ready draw record for a single uploaded feature or merged layer.
 */
export interface GpuFeatureDraw {
    /** Vertex buffer with interleaved position data. */
    vBuf: GPUBuffer;

    /** Index buffer containing triangle indices. */
    iBuf: GPUBuffer;

    /** Number of indices issued for the indexed draw call. */
    indexCount: number;
    /** Offset into a layer-wide index buffer. */
    firstIndex?: number;

    /** Uniform buffer carrying encoded layer and object ids. */
    idBuf: GPUBuffer;
}

/** Triangulated geometry bundle for one rendered layer. */
export interface LayerMeshData {
    /** Triangulated geometry chunks uploaded for the layer. */
    geometries: LayerGeometry[];
    /** Centerline expansion inputs, in the same order as geometries. */
    lines?: PolylineData;
    /** Per-feature ranges for a contiguous indexed mesh. */
    components?: LayerComponent[];

    /** Layer configuration associated with the geometry. */
    layer: RenderLayer & { type: NonNullable<RenderLayer['type']> };

    /** Zero-based layer index in the render request. */
    layerIndex: number;
}

/** Encoded aggregation metadata for one rendered feature. */
export interface LayerFeatureMeta {
    /** Encoded class index. */
    classIndex: number;

    /** Encoded object bucket index. */
    objectIndex: number;
}

/** Aggregation metadata resolved for a render request. */
export interface RenderMetadata {
    /** Ordered class names: the `countAs` or type of each layer, then the background. */
    classNames: string[];

    /** Ordered object keys used by object aggregation. */
    objectKeys: string[];
    objects: RenderObject[];

    /** Class index for each input layer. */
    classIndexByLayer: number[];

    /** Per-layer feature metadata used during object aggregation. */
    featureMetaByLayer: Map<AutkId, LayerFeatureMeta>[];

    /** Indicates whether class aggregation is enabled. */
    includeClasses: boolean;

    /** Indicates whether object aggregation is enabled. */
    includeObjects: boolean;

    /** Bit flags passed to the count shader. */
    flags: number;
}

/** GPU buffers used by the count/aggregation pass. */
export interface CountBuffers {
    /** Storage buffer for class or object counts. */
    totalsBuf: GPUBuffer;

    /** Per-sample flags for counting each object once. */
    objectBuf: GPUBuffer;

    /** Storage buffer mapping samples back to collection indices. */
    sampleSourcesBuf: GPUBuffer;

    /** Uniform buffer containing count-pass parameters. */
    paramsBuf: GPUBuffer;

    /** Allocated byte size of `totalsBuf`. */
    totalsSize: number;
}

/** The feature behind an object column, independent of the encoded column key. */
export interface RenderObject {
    layerId: string;
    autkId: AutkId;
    /** String form of the requested objectIdProperty, falling back to the session ID. */
    objectId: string;
}

/** Per-object visibility metric written into aggregated render results. */
export interface RenderObjectMetric extends RenderObject {
    /** Indicates whether the object was visible in at least one sample. */
    visible: boolean;

    /** Fraction of samples in which the object was visible. */
    sampleRatio: number;
    coverage?: { visiblePixels: number; totalPixels: number; fraction: number };
}

/** Cached GPU render pipeline state reused across render batches. */
export interface CachedRenderPipeline {
    /** Render pipeline used for tiled geometry rendering. */
    renderPipeline: GPURenderPipeline;

    /** Bind-group layout for per-sample camera matrices. */
    camBGL: GPUBindGroupLayout;

    /** Bind-group layout for encoded layer/object ids. */
    idBGL: GPUBindGroupLayout;
}

/** Cached GPU compute pipeline state reused across count passes. */
export interface CachedCountPipeline {
    /** Compute pipeline used for class/object aggregation. */
    countPipeline: GPUComputePipeline;

    /** Bind-group layout for the count pass. */
    countBGL: GPUBindGroupLayout;
}

// ── Render pipeline ───────────────────────────────────────────────────────────

/**
 * Describes one geometry layer rendered for each sampled viewpoint.
 */
export interface RenderLayer {
    /** Unique layer identifier used to scope aggregation results. */
    id: string;

    /** GeoJSON collection in the same workspace coordinates as the viewpoints. */
    collection: FeatureCollection<Geometry | null>;

    /**
     * Omit to infer polylines or polygons. Specify semantic roles such as roads
     * and buildings explicitly. Mixed collections require a type or splitting.
     * Points, tiles and raster layers cannot be rendered as scene geometry.
     */
    type?: LayerType;

    /**
     * Class of the layer's pixels in class aggregation. Layers of the same class add up.
     * Object aggregation ignores it. Defaults to the layer type.
     */
    countAs?: string;

    /** Optional uniform full width for roads or polylines, in workspace units. */
    polylinesWidth?: number;
    /** Projected XY CRS for converting building height tags from meters to scene units.
     * Defaults to meter units. All input coordinates must already share a coordinate system. */
    crs?: string;
    /** Positive model Z multiplier for buildings, including bases and roofs. Defaults to 1. */
    buildingHeightScale?: number;

    /** Object key override. Missing or null values use the source feature’s session autkId. */
    objectIdProperty?: string;
}

/**
 * Controls how camera viewpoints are sampled from each derived origin.
 */
export interface RenderViewSampling {
    /** Number of horizontal render directions per feature; values below 1 are clamped to 1. */
    directions?: number;

    /** Starting azimuth in degrees for the first sample. @default 0 */
    azimuthOffsetDeg?: number;

    /** Shared vertical pitch in degrees applied to every sample. @default 0 */
    pitchDeg?: number;
}

/**
 * Selects how view origins are derived from the viewpoints collection.
 */
export type RenderViewpointStrategy =
    | { type: 'centroid' }
    | {
          /** Number of floors used to build the window layout. */
          floors: number;
          type: 'building-windows';
      };

/** Supply cameras directly or derive them from feature geometry. */
export type RenderViewpoints =
    | {
          /** GeoJSON features used to derive camera origins and receive results. */
          collection: FeatureCollection;
          /** Strategy used to derive origins. @default { type: 'centroid' } */
          strategy?: RenderViewpointStrategy;
          /** Camera sampling controls applied to each derived origin. */
          sampling?: RenderViewSampling;
          samples?: never;
      }
    | {
          /** Each feature receives its samples by autkId, even when its geometry is null. */
          collection: FeatureCollection<Geometry | null>;
          /** A feature can have any number of cameras, including none. */
          samples: readonly CameraSample[];
          strategy?: never;
          sampling?: never;
      };

/** Explicit cameras preserve the input geometry. A strategy may generate new window features. */
export type RenderCollection<V extends RenderViewpoints = RenderViewpoints> = IdentifiedCollection<
    FeatureCollection<V extends { samples: readonly CameraSample[] } ? V['collection']['features'][number]['geometry'] : Geometry>
>;

/**
 * Optional camera controls for the render pipeline.
 */
export interface RenderCameraOptions {
    /** Horizontal field of view in degrees. @default 90 */
    fov?: number;

    /** Optional clipping-plane overrides. */
    clip?: {
        /** Near clipping plane distance. @default 1 */
        near?: number;

        /** Far clipping plane distance. @default 5000 */
        far?: number;
    };
}

/**
 * Controls how sampled render results are reduced back onto the viewpoints collection.
 */
export type RenderAggregation =
    | {
          /** Aggregate pixels by layer type or by the `countAs` of a layer. */
          type: 'classes';

          /** Count the transparent render background as an extra bucket. */
          includeBackground?: boolean;

          /** Class name for the transparent render background. @default 'background' */
          backgroundLayerType?: string;
      }
    | {
          /** Aggregate per-object visibility metrics. */
          type: 'objects';
          /** Include per-object visible pixel totals and their share of all sampled pixels. */
          coverage?: 'tile-pixels';
      };

/**
 * Parameters for the render pipeline.
 */
export interface RenderPipelineParams<V extends RenderViewpoints = RenderViewpoints> {
    /** Viewpoint aggregation uses feature IDs implicitly. */
    output?: readonly ['featureId'];
    /** Geometry layers rendered from each sampled camera. */
    layers: RenderLayer[];

    /** Reduction strategy applied after rendering. */
    aggregation: RenderAggregation;

    /** Viewpoints with supplied cameras or a sampling strategy. */
    viewpoints: V;

    /** Optional camera controls. */
    camera?: RenderCameraOptions;

    /**
     * Shared x/y coordinate origin for mesh and camera precision. Defaults to the viewpoints' origin
     * or, with `viewpoints.samples`, to the center of their eyes.
     * Reuse the same origin when comparing scenes or different subsets of one viewpoint collection.
     */
    coordinateOrigin?: [number, number];

    /** Tile resolution in pixels; must be a positive integer multiple of 8. @default 64 */
    tileSize?: number;
}
