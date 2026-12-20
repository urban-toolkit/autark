/**
 * @module AutkCompute
 * Unified GPU compute entry point for feature analysis and render sampling.
 *
 * This module exposes `AutkComputeEngine`, which coordinates the GPGPU and
 * render pipelines over shared GeoJSON feature collections.
 */

import { FeatureCollection, Geometry } from 'geojson';

import { runAlgorithm, type AlgorithmParams } from './algorithms/registry';
import { ComputeGpgpu } from './compute-gpgpu';
import { ComputeRender } from './compute-render';

import type { AggregateParams, GpgpuPipelineParams, RenderPipelineParams } from './api';

export type {
    RenderLayer,
    RenderViewSampling,
    RenderViewpointStrategy,
    RenderViewpoints,
    RenderCameraOptions,
    RenderAggregation,
    GpgpuPipelineParams,
    RenderPipelineParams,
} from './api';

/**
 * Main compute engine for GPGPU analysis and render sampling.
 *
 * `AutkComputeEngine` provides the package-level API for running analytical and
 * render compute passes. It accepts GeoJSON feature collections and writes the
 * results back to `feature.properties.compute` on the returned collection.
 *
 * @example
 * const compute = new AutkComputeEngine();
 * await compute.gpgpuPipeline(params);
 */
export class AutkComputeEngine {
    /** Run a built-in or registered algorithm over numeric feature attributes. */
    run<G extends Geometry | null>(params: AlgorithmParams<G>) {
        return runAlgorithm(params);
    }

    /** Fit a portable model for subsequent prediction or transformation. */
    async fit<G extends Geometry | null>(params: AlgorithmParams<G>) {
        const { model } = await this.run(params);
        if (!model) throw new Error('Algorithm did not produce a reusable model.');
        return model;
    }

    /** Shared GPGPU pipeline implementation. */
    private _gpgpu = new ComputeGpgpu();
    /** Shared render pipeline implementation. */
    private _render = new ComputeRender();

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
    gpgpuPipeline<G extends Geometry | null>(params: AggregateParams<G>): Promise<FeatureCollection<null>>;
    gpgpuPipeline<G extends Geometry | null>(params: GpgpuPipelineParams<G>): Promise<FeatureCollection<G>>;
    async gpgpuPipeline<G extends Geometry | null>(params: GpgpuPipelineParams<G> | AggregateParams<G>) {
        if (params.scope?.type === 'group' || params.scope?.type === 'collection')
            return this._gpgpu.run(params as AggregateParams<G>);
        return this._gpgpu.run(params as GpgpuPipelineParams<G>);
    }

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
    async renderPipeline(params: RenderPipelineParams): Promise<FeatureCollection> {
        return this._render.run(params);
    }
}
