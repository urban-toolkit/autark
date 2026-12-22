# Compute public API at cc8304f7

For the current workspace, use the [Compute guide](../05-COMPUTE.md), [examples](../../archive/compute/EXAMPLES.md) and [engine API](../../archive/compute/REFERENCE.md#api-summary). The inventory below records the earlier revision.

[Report and counting rules](../10-PUBLIC-API.md) · [Entry point](../../../autk-compute/src/index.ts) · [Package manifest](../../../autk-compute/package.json)

`@urban-toolkit/autk-compute` at `cc8304f7` exposes 7 runtime names and 10 type-only names.

## Classes

| Class | Declared methods | Source |
| --- | ---: | --- |
| [`AutkComputeEngine`](#autkcomputeengine) | 2 | [`engine.ts`](../../../autk-compute/src/engine.ts) |
| [`ComputeGpgpu`](#computegpgpu) | 1 | [`pipelines/gpgpu/gpgpu.ts`](../../../autk-compute/src/pipelines/gpgpu/gpgpu.ts) |
| [`ComputeRender`](#computerender) | 1 | [`pipelines/render/render.ts`](../../../autk-compute/src/pipelines/render/render.ts) |
| [`GpuPipeline`](#gpupipeline) | 0 | [`workspace/runtime/gpu-pipeline.ts`](../../../autk-compute/src/workspace/runtime/gpu-pipeline.ts) |

### AutkComputeEngine

```typescript
class AutkComputeEngine {
    gpgpuPipeline<G extends Geometry | null>(params: GpgpuPipelineParams<G>): Promise<FeatureCollection<G>>;
    renderPipeline(params: RenderPipelineParams): Promise<FeatureCollection>;
}
```

### ComputeGpgpu

```typescript
class ComputeGpgpu extends GpuPipeline {
    run<G extends Geometry | null>(params: GpgpuPipelineParams<G>): Promise<FeatureCollection<G>>;
}
```

### ComputeRender

```typescript
class ComputeRender extends GpuPipeline {
    run(params: RenderPipelineParams): Promise<FeatureCollection>;
}
```

### GpuPipeline

```typescript
abstract class GpuPipeline {
}
```

## Functions

[`pipelines/render/viewpoint.ts`](../../../autk-compute/src/pipelines/render/viewpoint.ts)

```typescript
function buildCameraMatrices(samples: CameraSample[], origin: [
    number,
    number
], fovDeg: number, near: number, far: number): Float32Array;
function expandCameraSamples(origins: ViewOrigin[], viewSampling?: RenderViewSampling): CameraSample[];
function generateViewOrigins(collection: FeatureCollection): ViewOrigin[];
```

## Type-only exports

Each link opens the source that defines the listed types.

| Source | Names |
| --- | --- |
| [`pipelines/types.ts`](../../../autk-compute/src/pipelines/types.ts) | `GpgpuPipelineParams`, `RenderAggregation`, `RenderCameraOptions`, `RenderLayer`, `RenderPipelineParams`, `RenderViewpoints`, `RenderViewpointStrategy`, `RenderViewSampling` |
| [`pipelines/render/viewpoint.ts`](../../../autk-compute/src/pipelines/render/viewpoint.ts) | `CameraSample`, `ViewOrigin` |
