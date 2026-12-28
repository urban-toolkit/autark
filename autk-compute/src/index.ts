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

/** Directional pictures and rays, by the names that main has, over a triangle mesh and numbered points. */
export type { PreparedScene, DirectionalInput, DirectionalOptions, DirectionalResult } from './render/directional';
export type { DirectionSampling, Vector3 } from './render/projection';
export { ComputeRaycast } from './raycast/raycast';
export type { PreparedRayScene, RaySceneInput, RaycastOptions, RaycastResult, RayHit } from './raycast/raycast';
export type { TriangleMesh as RayMesh } from './raycast/triangles';

/** GPU matrices that stay on the device between passes. */
export { GpuWorkspace } from './runtime/workspace';
export type { GpuMatrix } from './runtime/workspace';

/** Viewpoint utilities. */
export {
    generateViewOrigins,
    expandCameraSamples,
    buildCameraMatrices,
} from './viewpoint';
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
} from './api';

