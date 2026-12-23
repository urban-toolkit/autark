/**
 * @module AutkCompute
 * Public entry point for the `@urban-toolkit/autk-compute` package.
 *
 * This module re-exports the compute engine, pipeline helpers, viewpoint
 * utilities, and shared types used by package consumers.
 */

/** Engine. */
export { AutkComputeEngine } from './engine';

/** Registered algorithms and learned models. */
export {
    registerAlgorithm,
    listAlgorithms,
    registeredAlgorithm,
    hasRegisteredAlgorithm,
    unregisterAlgorithm,
    checkAlgorithm,
} from './algorithms/registry';
export type {
    AlgorithmDefinition,
    AlgorithmResult,
    AlgorithmContext,
    StructuredAlgorithmContext,
    InputBindings,
    AlgorithmParams,
    ModelSnapshot,
    PipelineStep,
    PipelineParams,
} from './algorithms/registry';
export type { ColumnStatistics } from './algorithms/builtin/statistics/descriptive';
export { ComputeModel } from './algorithms/model';
export { ComputePipeline, ComputePipelineModel, type PipelineSnapshot } from './algorithms/pipeline';
export type {
    GpuAlgorithmDefinition,
    GpuAlgorithmParams,
    GpuAlgorithmResult,
    GpuFittedModel,
    GpuStatistics,
    MatrixFields,
} from './algorithms/resident';
export type { ModelData } from './algorithms/serialization';
export type {
    AlgorithmParameters,
    PortableValue,
    ModelFormat,
    ModelMatrix,
    ModelTensor,
} from './algorithms/serialization';

/** GPGPU, render and raycast pipelines. */
export { ComputeGpgpu } from './pipelines/gpgpu/gpgpu';
export type { GpuFeatureResult } from './pipelines/gpgpu/gpgpu';
export { ComputeRaycast } from './pipelines/raycast/raycast';
export type { FeatureTriangleLayer, RaySceneInput, RayFeature } from './pipelines/triangle-scene';
export type { TriangleMesh as RayMesh } from './workspace/stdlib/geometry/triangles';
export type {
    PreparedRayScene,
    RaycastOptions,
    GpuRaycastOptions,
    RaycastResult,
    RaySample,
    RayFeatureCounts,
    RayHit,
} from './pipelines/raycast/types';
export type {
    PreparedScene,
    DirectionalInput,
    FeatureDirectionalInput,
    PackedDirectionalInput,
    FeatureDirectionalResult,
    PreparedFeatureScene,
    DirectionalOptions,
    GpuReceivers,
    GpuDirectionalOptions,
    DirectionalResult,
} from './pipelines/render/directional';
export type {
    PixelAttribute,
    PixelOutput,
    PixelView,
    PixelRenderParams,
    PixelSceneInput,
    PreparedPixelRender,
    RenderPixels,
    GpuRenderPixels,
} from './pipelines/render/pixels';
export type {
    DirectionSampling,
    DirectionalFrame,
    DirectionalProjection,
    Vector3,
} from './pipelines/render/projection';
export { ComputeRender } from './pipelines/render/render';
export type { RenderObject, RenderObjectMetric } from './pipelines/render/types';
export type { GpuRenderResult } from './pipelines/render/render';
export type {
    RenderLayer,
    RenderCameraOptions,
    RenderViewSampling,
    RenderAggregation,
    RenderPipelineParams,
    RaycastPipelineParams,
    RenderViewpoints,
    RenderViewpointStrategy,
    GpgpuPipelineParams,
    AggregateParams,
    AggregateScope,
    FeatureSet,
} from './pipelines/types';

/** GPU composition and numerical primitives. */
export type { RandomOptions, UniformOptions, PermutationOptions } from './workspace/stdlib/random/random';
export type { Neighborhood, NeighborReduction, NeighborReductionOptions } from './workspace/stdlib/graph/neighborhood';
export type { IterationOptions } from './workspace/stdlib/matrix/iteration';
export type { GpuFeatureReferences } from './workspace/stdlib/graph/feature-references';
export { GpuWorkspace } from './workspace/workspace';
export type { GpuMatrix, MatrixData, Kernel, RowKernel, Reduction } from './workspace/workspace';
export type { SymmetricEigenResult } from './workspace/stdlib/linear-algebra/eigen';
export type { LeastSquaresResult } from './workspace/stdlib/linear-algebra/least-squares';
export type { ScanOptions } from './workspace/stdlib/ordering/scan';
export type { SortOptions } from './workspace/stdlib/ordering/sort';
export type { SpatialIndexOptions, SpatialStrategy } from './workspace/stdlib/spatial/indexing/spatial-index';
export type {
    NeighborOptions,
    TopKOptions,
    RadiusOptions,
    GpuNeighborhood,
    GpuSpatialIndex,
} from './workspace/stdlib/spatial/neighbors';
export type {
    SpatialNeighbor,
    SpatialWeightsOptions,
    SpatialWeightsInput,
    GpuSpatialWeights,
    GpuMatrixWeights,
    GpuFeatureWeights,
} from './workspace/stdlib/spatial/weights';
export type { CovarianceOptions } from './workspace/stdlib/statistics/covariance';
export type { ColumnMoments } from './workspace/stdlib/statistics/moments';

/** Feature fields. */
export type {
    FieldProgram,
    GpuFieldProgram,
    GpuFieldResult,
    FieldSpec,
    FieldSchema,
    GpuField,
    GpuFields,
    FieldValue,
    HostFields,
    HostMatrix,
} from './workspace/stdlib/data/types';

/** Viewpoints and sampling. */
export { generateViewOrigins, expandCameraSamples, buildCameraMatrices } from './pipelines/render/viewpoint';
export type { ViewOrigin, CameraSample } from './pipelines/render/viewpoint';

/** Low-level pipeline base. */
export { GpuPipeline } from './workspace/runtime/gpu-pipeline';
