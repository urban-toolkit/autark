/**
 * @module AutkComputeApi
 * Typed parameter definitions for the render and GPGPU compute pipelines.
 *
 * This module defines the public configuration shapes consumed by the render
 * and GPGPU pipelines.
 */

import { FeatureCollection, Geometry } from 'geojson';

import { LayerType } from '@urban-toolkit/autk-core';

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

    /** Optional uniform full width for roads or polylines, in workspace units. */
    polylinesWidth?: number;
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

/**
 * Configures the collection and strategy used to derive render viewpoints.
 */
export interface RenderViewpoints {
    /** GeoJSON collection used to derive camera origins and receive results. */
    collection: FeatureCollection;

    /** Strategy used to derive origins. @default { type: 'centroid' } */
    strategy?: RenderViewpointStrategy;

    /** Camera sampling controls applied to each derived origin. */
    sampling?: RenderViewSampling;
}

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
          /** Aggregate pixels by layer type. */
          type: 'classes';

          /** Count the transparent render background as an extra bucket. */
          includeBackground?: boolean;

          /** Layer type used for the transparent render background. @default 'background' */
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
export interface RenderPipelineParams {
    /** Geometry layers rendered from each sampled camera. */
    layers: RenderLayer[];

    /** Reduction strategy applied after rendering. */
    aggregation: RenderAggregation;

    /** Viewpoint collection and origin/sampling strategy used for the render pass. */
    viewpoints: RenderViewpoints;

    /** Optional camera controls. */
    camera?: RenderCameraOptions;

    /**
     * Shared x/y coordinate origin for mesh and camera precision. Defaults to the viewpoints' origin.
     * Reuse the same origin when comparing scenes or different subsets of one viewpoint collection.
     */
    coordinateOrigin?: [number, number];

    /** Tile resolution in pixels; must be a positive integer multiple of 8. @default 64 */
    tileSize?: number;
}

// ── GPGPU pipeline ────────────────────────────────────────────────────────────

/**
 * Parameters for the GPGPU pipeline.
 */
export interface GpgpuPipelineParams<G extends Geometry | null = Geometry> {
    /** Defaults to one computation per row. */
    scope?: { type: 'feature' } | { type: 'feature-set'; set: FeatureSet };
    /** GeoJSON FeatureCollection to process. */
    collection: FeatureCollection<G>;

    /** Maps WGSL names to feature paths. Use `geometry` to bind GeoJSON positions and topology automatically. */
    variableMapping: Record<string, string>;

    /** Per-feature fixed-length arrays keyed by WGSL variable name; lengths must be nonnegative integers. */
    attributeArrays?: Record<string, number>;

    /** Per-feature matrices; dimensions must be positive integers, or rows: 'auto' (empty matrices report zero rows). */
    attributeMatrices?: Record<string, { rows: number | 'auto'; cols: number }>;

    /** Global scalar constants shared across the dispatch, backed by uniform buffers. */
    uniforms?: Record<string, number>;

    /** Global read-only arrays backed by storage buffers; WGSL accesses name[index] and name_length (u32). */
    uniformArrays?: Record<string, number[]>;

    /** Global read-only, row-major storage matrices; WGSL accesses name[row * name_cols + col], name_rows/name_cols (u32). */
    uniformMatrices?: Record<string, { data: number[][]; cols: number }>;

    /** WGSL function body inserted into the generated `compute_value` function. */
    wgslBody: string;

    /** Name of the single output field written when the shader returns one value. */
    resultField?: string;

    /** Output column names for array or vector results. */
    outputColumns?: string[];
}

/** Member IDs refer to the primary and secondary collection's session identities. */
export interface FeatureSet {
    collection: FeatureCollection<Geometry | null>;
    variableMapping: Record<string, string>;
    members?: ReadonlyMap<number, readonly number[]>;
    attributeArrays?: Record<string, number>;
    attributeMatrices?: Record<string, { rows: number | 'auto'; cols: number }>;
}
export type AggregateScope = { type: 'group'; groupBy: string } | { type: 'collection' };
export type AggregateParams<G extends Geometry | null = Geometry | null> = Omit<GpgpuPipelineParams<G>, 'scope'> & {
    scope: AggregateScope;
    reduction?: import('./runtime/workspace').Reduction;
};
