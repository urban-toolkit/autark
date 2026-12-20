/**
 * @module AutkCompute
 * Public entry point for the `@urban-toolkit/autk-compute` package.
 *
 * This module re-exports the compute engine, pipeline helpers, viewpoint
 * utilities, and shared types used by package consumers.
 */

/** Unified compute engine. */
export { AutkComputeEngine } from './compute';

/** GPGPU compute pipeline. */
export { ComputeGpgpu } from './compute-gpgpu';

/** Render compute pipeline. */
export { ComputeRender } from './compute-render';

/** Shared GPU compute pipeline base class. */
export { GpuPipeline } from './compute-pipeline';

/** Viewpoint utilities. */
export { generateViewOrigins, expandCameraSamples, buildCameraMatrices } from './viewpoint';
export type { ViewOrigin, CameraSample } from './viewpoint';

/** Public pipeline parameter types. */
export type {
    RenderLayer,
    RenderCameraOptions,
    RenderViewSampling,
    RenderAggregation,
    RenderPipelineParams,
    RenderViewpoints,
    RenderViewpointStrategy,
    GpgpuPipelineParams,
    AggregateParams,
    AggregateScope,
    FeatureSet,
} from './api';

export { GpuWorkspace } from './runtime/workspace';
export type { GpuMatrix, Kernel, Reduction } from './runtime/workspace';
export {
    registerAlgorithm,
    registeredAlgorithm,
    hasRegisteredAlgorithm,
    unregisterAlgorithm,
    checkAlgorithm,
    ComputeModel,
} from './algorithms/registry';
export type {
    AlgorithmDefinition,
    AlgorithmContext,
    AlgorithmParams,
    ModelData,
    ModelSnapshot,
} from './algorithms/registry';
export type { PreparedScene, DirectionalInput, DirectionalOptions, DirectionalResult } from './render/directional';
export type { DirectionSampling, Vector3 } from './render/projection';
export type { ColumnStatistics } from './algorithms/statistics';

export { ComputeRaycast } from './compute-raycast';
export type { PreparedRayScene, RaycastOptions, RaycastResult, RayHit } from './compute-raycast';
export type { RaySceneInput, RayMesh } from './raycast/bvh';
