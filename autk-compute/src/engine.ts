/**
 * @module AutkCompute
 * Unified entry point for algorithms, GPU pipelines, reusable scenes and workspaces.
 */

import { snapshotFeatures } from './feature-snapshot';
import type { FieldProgram, FieldSchema } from './workspace/stdlib/data/feature-fields';
import type { IdentifiedCollection } from '@urban-toolkit/autk-core';
import { FeatureCollection, Geometry } from 'geojson';

import { ComputePipeline } from './algorithms/pipeline';
import { listAlgorithms, type AlgorithmParams, type PipelineStep } from './algorithms/registry';
import { ComputeGpgpu } from './pipelines/gpgpu/gpgpu';
import { runAlgorithm } from './algorithms/execution';
import { ComputeRaycast } from './pipelines/raycast/raycast';
import type { PreparedRayScene, RaycastResult } from './pipelines/raycast/types';
import type { RenderCollection, RenderViewpoints } from './pipelines/render/types';
import { ComputeRender } from './pipelines/render/render';
import type { RaySceneInput } from './pipelines/triangle-scene';
import type { DirectionalInput, PreparedScene, FeatureDirectionalResult, FeatureDirectionalInput, PackedDirectionalInput, PreparedFeatureScene } from './pipelines/render/directional';
import type {
    PixelOutput,
    PixelRenderParams,
    PixelSceneInput,
    PreparedPixelRender,
    RenderPixels,
} from './pipelines/render/pixels';
import { GpuWorkspace } from './workspace/workspace';

import type {
    AggregateParams,
    GpgpuPipelineParams,
    RaycastPipelineParams,
    RenderPipelineParams,
} from './pipelines/types';

export type {
    RenderLayer,
    RenderViewSampling,
    RenderViewpointStrategy,
    RenderViewpoints,
    RenderCameraOptions,
    RenderAggregation,
    GpgpuPipelineParams,
    RaycastPipelineParams,
    RenderPipelineParams,
} from './pipelines/types';

/**
 * Run individual analyses or combine prepared scenes and numeric operations.
 * The caller owns scenes returned by prepare methods and disposes them after use.
 *
 * @example
 * const compute = new AutkComputeEngine();
 * await compute.gpgpuPipeline(params);
 */
export class AutkComputeEngine {
    /** List built-in and custom definitions from the shared registry without acquiring a GPU. */
    listAlgorithms() {
        return listAlgorithms();
    }

    /** Run a built-in or registered algorithm over numeric attributes or structured feature fields. */
    run<G extends Geometry | null, A extends string = string>(params: AlgorithmParams<G> & { algorithm: A }) {
        return runAlgorithm(params);
    }

    /** Compose trainable algorithms without materializing intermediate feature collections. */
    pipeline(steps: readonly PipelineStep[]) {
        return new ComputePipeline(steps);
    }

    /** Fit a portable model for subsequent prediction or transformation. */
    async fit<G extends Geometry | null, A extends string = string>(params: AlgorithmParams<G> & { algorithm: A }) {
        const { model } = await runAlgorithm(params, true);
        if (!model) throw new Error('Algorithm did not produce a reusable model.');
        return model;
    }

    /** Shared GPGPU pipeline implementation. */
    private _gpgpu = new ComputeGpgpu();
    /** Shared render pipeline implementation. */
    private _render = new ComputeRender();
    private _raycast = new ComputeRaycast();

    /**
     * Runs the GPGPU pipeline and writes results to `feature.properties.compute`.
     *
     * @param params Pipeline parameters.
     * @returns Promise resolving to the input collection with computed values attached.
     * @throws If `resultField` or `outputColumns` is missing, or WGSL identifiers are invalid.
     * @throws If the GPU rejects the pass with a validation, out-of-memory or internal error; the message includes the GPU's message.
     * @example
     * const engine = new AutkComputeEngine();
     * const result = await engine.gpgpuPipeline({
     *   collection: fc,
     *   variableMapping: { pop: 'properties.population' },
     *   wgslBody: 'return pop * 1.5;',
     *   resultField: 'scaledPop',
     * });
     */
    gpgpuPipeline<const S extends FieldSchema, G extends Geometry | null>(
        params: FieldProgram<S, G>,
    ): Promise<IdentifiedCollection<FeatureCollection<G>>>;
    gpgpuPipeline<G extends Geometry | null>(params: AggregateParams<G>): Promise<IdentifiedCollection<FeatureCollection<null>>>;
    gpgpuPipeline<G extends Geometry | null>(params: GpgpuPipelineParams<G>): Promise<IdentifiedCollection<FeatureCollection<G>>>;
    async gpgpuPipeline<G extends Geometry | null>(
        params: GpgpuPipelineParams<G> | AggregateParams<G> | FieldProgram<FieldSchema, G>,
    ) {
        if ('execute' in params) return this._gpgpu.run(params);
        if (params.scope?.type === 'group' || params.scope?.type === 'collection')
            return this._gpgpu.run(params as AggregateParams<G>);
        return this._gpgpu.run(params as GpgpuPipelineParams<G>);
    }

    /** Render the requested pixel attributes for a single camera. */
    renderPipeline<const O extends PixelOutput>(params: PixelRenderParams<O>): Promise<RenderPixels<O>>;
    /**
     * Runs the render pipeline and writes metrics to `feature.properties.compute.render`.
     *
     * @param params Pipeline parameters.
     * @returns Promise resolving to the viewpoints collection with aggregated render metrics.
     * @throws If no layers are provided or `tileSize` is invalid.
     * @example
     * const engine = new AutkComputeEngine();
     * const result = await engine.renderPipeline({
     *   layers: [{ id: 'b', collection: fc, type: 'buildings' }],
     *   viewpoints: { collection: vpFC },
     *   aggregation: { type: 'classes' },
     * });
     */
    renderPipeline<V extends RenderViewpoints>(params: RenderPipelineParams<V>): Promise<RenderCollection<V>>;
    async renderPipeline(params: PixelRenderParams | RenderPipelineParams) {
        if (!('aggregation' in params)) return this._render.run(params);
        return this._render.run(params);
    }

    /**
     * Trace one batch of rays and release its temporary scene before returning.
     * Use prepareRaycast when several queries share the same geometry.
     */
    async raycastPipeline<P extends RaycastPipelineParams>(params: P): Promise<RaycastResult<P['origins'], P>>;
    async raycastPipeline(params: RaycastPipelineParams): Promise<RaycastResult> {
        const { mesh, layers, coordinateOrigin, ...options } = params;
        options.signal?.throwIfAborted();
        if ((mesh === undefined) === (layers === undefined)) {
            throw new Error('Supply exactly one ray scene source, mesh or layers.');
        }
        // Preparation yields before the scene can pack query inputs.
        if ('features' in options.origins) options.origins = snapshotFeatures(options.origins);
        else options.origins = options.origins.slice();
        options.sampling = structuredClone(options.sampling);
        options.query = { ...options.query };
        const scene = await this.prepareRaycast(mesh ? { mesh, coordinateOrigin } : { layers, coordinateOrigin });
        try {
            options.signal?.throwIfAborted();
            return await scene.run(options);
        } finally {
            await scene.dispose();
        }
    }

    /** Use mode 'pixels' for repeated camera renders. The default prepares directional depth queries. */
    prepareRender(input: PixelSceneInput): Promise<PreparedPixelRender>;
    prepareRender(input: FeatureDirectionalInput): Promise<PreparedFeatureScene>;
    prepareRender(input: PackedDirectionalInput): Promise<PreparedScene>;
    prepareRender(input: DirectionalInput): Promise<PreparedFeatureScene | PreparedScene>;
    prepareRender(input: PixelSceneInput | DirectionalInput) {
        if (input.mode === 'pixels') return this._render.prepare(input);
        return this._render.prepare(input);
    }

    /** Build a reusable spatial index for ray queries, GPU hits and scatter operations. */
    prepareRaycast<S extends RaySceneInput>(input: S): Promise<PreparedRayScene<S>> {
        return this._raycast.prepare(input);
    }

    /** Share GPU matrices inside the callback. Read any needed results before it returns. */
    workspace<T>(execute: (gpu: GpuWorkspace) => Promise<T>, signal?: AbortSignal): Promise<T> {
        return GpuWorkspace.run(execute, signal);
    }

    /** Combine consecutive directional summaries by observer ID. */
    reduceFeatureRuns(chunks: readonly FeatureDirectionalResult[], signal?: AbortSignal) {
        return this._gpgpu.reduceFeatureRuns(chunks, signal);
    }

    /** Count positive observations and longest runs in ordered byte masks. An index of -1 breaks a run. */
    reduceRuns(masks: readonly Uint8Array[], order: readonly number[], signal?: AbortSignal) {
        return this._gpgpu.reduceRuns(masks, order, signal);
    }
}
