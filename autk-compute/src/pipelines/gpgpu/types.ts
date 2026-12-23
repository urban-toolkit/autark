/**
 * @module AutkComputeGpgpu
 * Type definitions for the GPGPU compute pipeline.
 *
 * This module defines the configuration shapes consumed by `ComputeGpgpu`.
 */

/// <reference types="@webgpu/types" />

import type { FeatureCollection, Geometry } from 'geojson';
import type { AutkId, TypedArray, TypedArrayConstructor } from '@urban-toolkit/autk-core';

/**
 * Metadata for a global scalar or read-only storage array exposed to the generated WGSL shader.
 */
export type GlobalVarMeta =
    /** Single f32 uniform value. */
    | { kind: 'scalar'; name: string }
    /** Fixed-length read-only storage array of f32 values. */
    | { kind: 'array'; name: string; length: number }
    /** Fixed-size read-only storage matrix of f32 values in row-major order. */
    | { kind: 'matrix'; name: string; rows: number; cols: number };

/**
 * Complete compute shader configuration consumed by {@link ComputeGpgpu.runCompute}.
 * @inline
 */
export interface ComputeConfig {
    /** WGSL source code for the compute shader. */
    shader: string;

    /** Shader entry-point function name. @default 'main' */
    entryPoint?: string;

    /** Workgroup dispatch dimensions. Omitted trailing values default to `1`. */
    dispatchSize: [number, number?, number?];

    /** Named input buffers keyed by WGSL variable name. */
    inputs: {
        [name: string]: {
            /** Buffer type used by the WGSL declaration. */
            type: 'storage' | 'uniform';
            /** Typed array uploaded before the dispatch runs. */
            data: TypedArray;
            /** Binding index in the shader bind group. */
            binding: number;
            /** Bind group index. @default 0 */
            group?: number;
        };
    };

    /** Named output storage buffers keyed by WGSL variable name. */
    outputs: {
        [name: string]: {
            /** Buffer size in bytes. */
            size: number;
            /** Binding index in the shader bind group. */
            binding: number;
            /** Bind group index. @default 0 */
            group?: number;
            /** TypedArray constructor used to wrap the readback result. */
            arrayType?: TypedArrayConstructor;
        };
    };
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
    members?: ReadonlyMap<AutkId, readonly AutkId[]>;
    attributeArrays?: Record<string, number>;
    attributeMatrices?: Record<string, { rows: number | 'auto'; cols: number }>;
}
export type AggregateScope = { type: 'group'; groupBy: string } | { type: 'collection' };
export type AggregateParams<G extends Geometry | null = Geometry | null> = Omit<GpgpuPipelineParams<G>, 'scope'> & {
    scope: AggregateScope;
    reduction?: import('../../workspace/workspace').Reduction;
};
