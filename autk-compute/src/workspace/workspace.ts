import {
    adjacency,
    degree,
    neighborReduce,
    type Neighborhood,
    type NeighborReduction,
    type NeighborReductionOptions,
} from './stdlib/graph/neighborhood';
import { generate, type UniformOptions, type PermutationOptions } from './stdlib/random/random';
import { shortestPaths } from './stdlib/graph/shortest-paths';
import { connectedComponents } from './stdlib/graph/connected-components';
import { buildPointTree, type SpatialIndexOptions, type PointTree } from './stdlib/spatial/indexing/spatial-index';
import { scan, type ScanOptions } from './stdlib/ordering/scan';
import { kernelDensity } from './stdlib/spatial/density';
import { correlation, covariance, type CovarianceOptions } from './stdlib/statistics/covariance';
import {
    spatialWeights,
    weightHandles,
    type SpatialWeightsInput,
    type GpuSpatialWeights,
} from './stdlib/spatial/weights';
import { batchRows, summarize, summarizeBatches, type GpuStatistics } from './stdlib/statistics/batches';
import { shiftColumns, moments, type ColumnMoments } from './stdlib/statistics/moments';
import { leastSquares, type LeastSquaresResult } from './stdlib/linear-algebra/least-squares';
import {
    radiusNeighbors,
    type RadiusOptions,
    type GpuNeighborhood,
    type GpuSpatialIndex,
    nearestNeighbors,
    topK,
    type NeighborOptions,
    type TopKOptions,
} from './stdlib/spatial/neighbors';
import { markMatrix } from './runtime/handles';
import type { FeatureCollection, Geometry } from 'geojson';
import {
    fieldHandles,
    prepareFields,
    readFields,
    uploadPacked,
    type FieldSchema,
    type FieldProgram,
    type GpuFieldProgram,
    type GpuFieldResult,
    type GpuFields,
} from './stdlib/data/feature-fields';
import { ComputeRender, type GpuRenderResult } from '../pipelines/render/render';
import type { RenderPipelineParams } from '../pipelines/types';
import type { PixelOutput, PixelRenderParams, GpuRenderPixels } from '../pipelines/render/pixels';
import { ComputeGpgpu, type GpuFeatureResult } from '../pipelines/gpgpu/gpgpu';
import { fitResident, runResident } from '../algorithms/execution';
import type { GpuAlgorithmParams } from '../algorithms/resident';
import { getSharedGpuDevice } from './runtime/device-manager';

import { argsort, type SortOptions } from './stdlib/ordering/sort';
import { histogram } from './stdlib/ordering/histogram';
import { compact } from './stdlib/ordering/compact';
import { symmetricEigen, type SymmetricEigenResult } from './stdlib/linear-algebra/eigen';
import { spatialLag } from './stdlib/spatial/lag';
import { squaredDistances } from './stdlib/spatial/distances';
import { iterate, type IterationOptions } from './stdlib/matrix/iteration';
import { CommandSequence } from './runtime/sequence';
import { GpuExecution } from './runtime/execution';
import type { GpuMatrix } from './runtime/buffers';
import { reduce, type Reduction, type ReductionGroups } from './stdlib/matrix/reduction';
import { orderedRuns, gather, transpose } from './stdlib/matrix/operations';
import { multiply } from './stdlib/linear-algebra/multiply';

export type { GpuMatrix, MatrixData } from './runtime/buffers';
export type { Kernel } from './runtime/execution';
export type { Reduction } from './stdlib/matrix/reduction';

// Only sibling engines can adopt storage or manage a long-lived scene workspace.
export const internal = Symbol('compute runtime');

/** Request-local ownership. Kernels submit in queue order without intermediate host copies. */
export class GpuWorkspace extends GpuExecution {
    private render?: ComputeRender;
    private gpgpu?: ComputeGpgpu;

    private constructor(
        device: GPUDevice,
        signal?: AbortSignal,
        pipelines?: Map<string, GPUComputePipeline>,
        counters?: { reads: number; bytesRead: number; liveBytes: number; peakBytes: number },
    ) {
        super(device, signal, pipelines, counters);
    }

    static async run<T>(execute: (gpu: GpuWorkspace) => Promise<T>, signal?: AbortSignal): Promise<T> {
        signal?.throwIfAborted();
        const gpu = new GpuWorkspace(await getSharedGpuDevice(), signal);
        try {
            const result = await execute(gpu);
            gpu.check();
            return result;
        } finally {
            gpu[internal]().close();
        }
    }

    /** Pack GeoJSON fields once for reuse by algorithms and WGSL kernels. */
    uploadFields<const S extends FieldSchema>(
        collection: FeatureCollection<Geometry | null>,
        schema: S,
        attributes?: Record<string, string>,
    ) {
        return this.scope([], async (gpu, keep) => {
            const fields = await uploadPacked(gpu, prepareFields(collection, schema, attributes));
            fieldHandles(fields).forEach(keep);
            return fields as GpuFields<S>;
        });
    }

    /** Download only the named fields supplied by the caller. */
    readFields(fields: GpuFields) {
        return readFields(this, fields);
    }

    /** Execute a feature or aggregate program. A single unnamed column defaults to value. */
    gpgpuPipeline<const S extends FieldSchema>(params: GpuFieldProgram<S>): Promise<{ outputs: GpuFields }>;
    gpgpuPipeline<const S extends FieldSchema, G extends Geometry | null>(
        params: FieldProgram<S, G>,
    ): Promise<GpuFieldResult<G>>;
    gpgpuPipeline(params: Parameters<ComputeGpgpu['runGpu']>[1]): Promise<GpuFeatureResult>;
    gpgpuPipeline(params: Parameters<ComputeGpgpu['runGpu']>[1] | FieldProgram | GpuFieldProgram) {
        if (this.commands) throw new Error('Run feature pipelines outside numerical sequences.');
        const pipeline = (this.gpgpu ??= new ComputeGpgpu());
        if ('fields' in params) return pipeline.runGpu(this, params);
        if ('execute' in params) return pipeline.runGpu(this, params);
        return pipeline.runGpu(this, params);
    }

    /** Keep pixel channels or aggregated visibility in this workspace for subsequent passes. */
    renderPipeline<const O extends PixelOutput>(params: PixelRenderParams<O>): Promise<GpuRenderPixels<O>>;
    renderPipeline(params: RenderPipelineParams): Promise<GpuRenderResult>;
    renderPipeline(params: PixelRenderParams | RenderPipelineParams) {
        if (this.commands) throw new Error('Run render pipelines outside numerical sequences.');
        const render = (this.render ??= new ComputeRender());
        if (!('aggregation' in params)) return render.runGpu(this, params);
        return render.runGpu(this, params);
    }

    /** Iterate a pure matrix update until all row displacements meet the tolerance. */
    iterate(initial: GpuMatrix, options: IterationOptions) {
        return iterate(this, initial, options);
    }

    /** Group successive numerical passes, reusing temporary storage until a
     * read or the end of the callback. Only the returned matrix escapes. */
    async sequence(inputs: readonly GpuMatrix[], execute: (gpu: GpuWorkspace) => Promise<GpuMatrix>) {
        const commands = this.commands ?? new CommandSequence();
        try {
            return await this.scope([...inputs], async (gpu, keep) => {
                gpu.commands = commands;
                const out = await execute(gpu);
                if (!this.commands) await gpu.flush();
                keep(out);
                return out;
            });
        } finally {
            if (!this.commands) commands.close();
        }
    }

    /** Keep row output in this workspace. Request model buffers and metrics explicitly. */
    run(params: GpuAlgorithmParams) {
        return runResident(this, params);
    }

    /** Train a workspace-local model without downloading predictions. */
    fit(params: GpuAlgorithmParams) {
        return fitResident(this, params);
    }

    // A child owns only its temporaries. Concurrent calls share compiled pipelines and counters,
    // but neither call can release another call's allocations or its caller's inputs.
    private async scope<T>(
        inputs: GpuMatrix[],
        execute: (gpu: GpuWorkspace, keep: (m: GpuMatrix) => void) => Promise<T>,
    ) {
        this.check();
        const child = new GpuWorkspace(this.device, this.signal, this.pipelines, this.counters);
        child.commands = this.commands;
        const retained = new Set<GpuMatrix>();
        try {
            for (const matrix of inputs) {
                child.buffers.set(matrix, this.buffer(matrix));
                child.borrowed.add(matrix);
            }
            const result = await execute(child, (m) => retained.add(m));
            this.check();
            for (const matrix of retained) child.buffer(matrix);
            for (const matrix of retained) {
                if (!child.borrowed.has(matrix)) child[internal]().transfer(matrix, this);
            }
            return result;
        } finally {
            child.disposeBuffers();
        }
    }

    static async [internal]() {
        return new GpuWorkspace(await getSharedGpuDevice());
    }

    [internal]() {
        return {
            signal: this.signal,
            scope: this.scope.bind(this),
            remember: this.rememberInput.bind(this),
            original: this.originalInput.bind(this),
            storage: (matrix: GpuMatrix, device: GPUDevice) => {
                if (this.commands) throw new Error('Bind external storage outside numerical sequences.');
                if (device !== this.device) throw new Error('GPU device changed.');
                return this.bindStorage(matrix);
            },
            // A prepared engine can bind request-local inputs for one dispatch.
            // The caller retains ownership, including on failed submissions.
            borrow: (source: GpuWorkspace, matrix: GpuMatrix) => {
                this.check();
                const alias = markMatrix(Object.freeze({ ...matrix }));
                this.buffers.set(alias, source[internal]().storage(matrix, this.device));
                return { alias, detach: () => this.buffers.delete(alias) };
            },
            transfer: (matrix: GpuMatrix, destination: GpuWorkspace) => {
                destination.check();
                if (destination.device !== this.device) throw new Error('GPU device changed.');
                const buffer = this.buffer(matrix);
                if (destination.counters !== this.counters) {
                    this.account(-buffer.size);
                    destination.account(buffer.size);
                }
                destination.buffers.set(matrix, buffer);
                this.buffers.delete(matrix);
            },
            close: () => {
                this.disposeBuffers();
                this.pipelines.clear();
            },
        };
    }

    /** Scan packed observations per row, least significant bit first. Out-of-range
     * indices break a run. Output columns are count, prefix, longest and suffix. */

    orderedRuns(bits: GpuMatrix, order: GpuMatrix) {
        return orderedRuns(this, bits, order);
    }

    /** Suggested row count for dense input chunks of the given width. */
    batchRows(cols: number, maximum?: number) {
        return batchRows(cols, this.maxMatrixBytes, maximum);
    }

    private statistics(inputs: GpuMatrix[], execute: (gpu: GpuWorkspace) => Promise<GpuStatistics>) {
        return this.scope(inputs, async (gpu, keep) => {
            const summary = await execute(gpu);
            if (summary.mean.rows === 2) summary.mean = gpu.columnRow(summary.mean);
            for (const m of [summary.min, summary.max, summary.mean, summary.variance, summary.standardDeviation])
                keep(m);
            return summary;
        });
    }

    /** Population statistics, including column bounds. */
    summarize(input: GpuMatrix) {
        return this.statistics([input], (gpu) => summarize(gpu, input));
    }

    /** Merge dense chunks into one resident summary without downloading partial results. */
    summarizeBatches(batches: Iterable<Float32Array> | AsyncIterable<Float32Array>, cols: number) {
        this.batchRows(cols);
        return this.statistics([], (gpu) => summarizeBatches(gpu, batches, cols));
    }

    /** Population statistics and centered observations. No CPU readback. */
    moments(input: GpuMatrix): Promise<ColumnMoments> {
        return this.scope([input], async (gpu, keep) => {
            const result = await moments(gpu, input);
            result.mean = gpu.columnRow(result.mean);
            Object.values(result).forEach(keep);
            return result;
        });
    }

    /** Subtract the corresponding column means, starting at an optional column offset. */
    center(input: GpuMatrix, mean: GpuMatrix, offset = 0) {
        return this.shift(input, mean, offset, false);
    }

    /** Restore the original column offsets after a centered calculation. */
    uncenter(input: GpuMatrix, mean: GpuMatrix, offset = 0) {
        return this.shift(input, mean, offset, true);
    }

    private shift(input: GpuMatrix, mean: GpuMatrix, offset: number, inverse: boolean) {
        return this.scope([input, mean], async (gpu, keep) => {
            if (
                input.kind !== 'f32' ||
                mean.kind !== 'f32' ||
                mean.rows !== 1 ||
                !Number.isSafeInteger(offset) ||
                offset < 0 ||
                offset + input.cols > mean.cols
            )
                throw new Error('Expected one f32 mean per input column.');
            const storage = gpu.buffer(mean);
            // This alias only lives inside the operation and never owns storage.
            const full = { ...mean, rows: storage.size / (mean.cols * 4) };
            gpu.buffers.set(full, storage);
            gpu.borrowed.add(full);
            const result = await shiftColumns(gpu, input, full, offset, inverse);
            keep(result);
            return result;
        });
    }

    /** Pearson matrix in input column order. Entries involving constant columns are zero. */
    correlation(input: GpuMatrix) {
        return this.matrixOperation([input], (gpu) => correlation(gpu, input));
    }

    /** Gaussian probability density at each query, in the same units as the samples. */
    kernelDensity(queries: GpuMatrix, samples: GpuMatrix, bandwidth = 1) {
        return kernelDensity(this, queries, samples, bandwidth);
    }

    /** Sample covariance between columns, centered by default. */
    covariance(input: GpuMatrix, options: CovarianceOptions = {}) {
        return this.scope([input], async (gpu, keep) => {
            const result = await covariance(gpu, input, options);
            keep(result);
            return result;
        });
    }

    /** Diagonalize a real symmetric matrix using its upper triangle. */
    symmetricEigen(input: GpuMatrix): Promise<SymmetricEigenResult> {
        return this.scope([input], async (gpu, keep) => {
            const result = await symmetricEigen(gpu, input);
            keep(result.values);
            keep(result.vectors);
            return result;
        });
    }

    /** Reproducible uniform f32 samples in [0, 1). Use a new stream for a new sequence. */
    random(rows: number, options: UniformOptions = {}) {
        return this.matrixOperation([], (gpu) => generate(gpu, rows, options.cols ?? 1, options, 'f32'));
    }

    /** Each column is a reproducible shuffle of row indices 0 through rows - 1. */
    permutation(rows: number, options: PermutationOptions = {}) {
        return this.matrixOperation([], (gpu) => generate(gpu, rows, options.count ?? 1, options, 'u32'));
    }

    /** Count outgoing neighbors of each row, including repeated entries. */
    degree(graph: Neighborhood) {
        return degree(this, graph);
    }

    /** Aggregate source columns over KNN or radius rows. Mode ties favor smaller values. */
    neighborReduce(
        values: GpuMatrix,
        graph: Neighborhood,
        op: NeighborReduction,
        options: NeighborReductionOptions = {},
    ) {
        return neighborReduce(this, values, graph, op, options);
    }

    /** Weak components numbered by first row. A zero mask excludes the vertex and gives it label -1. */
    connectedComponents(graph: Neighborhood, options: { mask?: GpuMatrix } = {}) {
        const { mask } = options;
        return this.matrixOperation([...adjacency(graph).inputs, ...(mask ? [mask] : [])], (gpu) =>
            connectedComponents(gpu, graph, mask),
        );
    }

    /** Minimum directed cost from marked rows. Use raw weights. Unreachable distances are -1.
     * Predecessors are zero-based, with self for sources and row count for unreachable rows. */
    shortestPaths(sources: GpuMatrix, graph: GpuSpatialWeights, { single = false } = {}) {
        return this.scope([sources, ...weightHandles(graph)], async (gpu, keep) => {
            const paths = await shortestPaths(gpu, sources, graph, single);
            keep(paths.distance);
            keep(paths.predecessor);
            return paths;
        });
    }

    /** Build a sparse neighborhood from feature IDs or nearest points. */
    spatialWeights(input: SpatialWeightsInput): Promise<GpuSpatialWeights> {
        return this.scope('points' in input ? [input.points] : [], async (gpu, keep) => {
            const result = await spatialWeights(gpu, input);
            weightHandles(result).forEach(keep);
            return result;
        });
    }

    /** Multiply each observation column by a sparse spatial weights matrix. */
    spatialLag(input: GpuMatrix, weights: GpuSpatialWeights) {
        return spatialLag(this, input, weights);
    }

    /** Solve X B ≈ Y. Optional alpha penalizes squared slopes. Check the returned rank flag. */
    leastSquares(
        input: GpuMatrix,
        target: GpuMatrix,
        options: { center: true; alpha?: number },
    ): Promise<LeastSquaresResult & { mean: GpuMatrix; intercept: GpuMatrix }>;
    leastSquares(
        input: GpuMatrix,
        target: GpuMatrix,
        options?: { center?: boolean; alpha?: number },
    ): Promise<LeastSquaresResult>;
    leastSquares(input: GpuMatrix, target: GpuMatrix, { center = false, alpha = 0 } = {}) {
        return this.scope([input, target], async (gpu, keep) => {
            const result = await leastSquares(gpu, input, target, center, alpha);
            keep(result.coefficients);
            keep(result.rankDeficient);
            if (result.mean) {
                result.mean = gpu.columnRow(result.mean);
                keep(result.mean);
            }
            if (result.intercept) keep(result.intercept);
            return result;
        });
    }

    private matrixOperation(inputs: GpuMatrix[], execute: (gpu: GpuWorkspace) => Promise<GpuMatrix>) {
        return this.scope(inputs, async (gpu, keep) => {
            const result = await execute(gpu);
            keep(result);
            return result;
        });
    }

    /** Prefix sums of an f32 or u32 column vector. */
    scan(input: GpuMatrix, options: ScanOptions = {}) {
        return this.matrixOperation([input], (gpu) => scan(gpu, input, options));
    }

    /** Count u32 keys in [0, bins). Ignore keys outside that interval. */
    histogram(input: GpuMatrix, bins: number) {
        return this.matrixOperation([input], (gpu) => histogram(gpu, input, bins));
    }

    /** Stable permutation of row indices by a selected column. */
    argsort(input: GpuMatrix, options: SortOptions = {}) {
        return this.matrixOperation([input], (gpu) => argsort(gpu, input, options));
    }

    /** Stable row sort by one column, ascending by default. */
    sort(input: GpuMatrix, options: SortOptions = {}) {
        return this.matrixOperation([input], async (gpu) => gpu.gather(input, await gpu.argsort(input, options)));
    }

    /** Keep rows with nonzero u32 flags in input order. Returns null if none qualify. */
    compact(input: GpuMatrix, mask: GpuMatrix) {
        return this.scope([input, mask], async (gpu, keep) => {
            const result = await compact(gpu, input, mask);
            if (result) keep(result);
            return result;
        });
    }

    /** Select rows in flattened index order or columns within each row. Invalid indices yield zeros. */
    gather(input: GpuMatrix, indices: GpuMatrix, axis: 'rows' | 'columns' = 'rows') {
        return gather(this, input, indices, axis);
    }

    /** Return k column indices per row of f32 scores. Ties favor smaller indices. */
    topK(input: GpuMatrix, options: TopKOptions) {
        return this.scope([input], async (gpu, keep) => {
            const indices = await topK(gpu, input, options);
            keep(indices);
            return indices;
        });
    }

    /** Exact Euclidean neighbor indices, closest first. Omit reference to exclude self. */
    nearestNeighbors(input: GpuMatrix, options: NeighborOptions = {}) {
        return this.nearest(input, options);
    }

    private nearest(input: GpuMatrix, options: NeighborOptions, tree?: PointTree) {
        return this.matrixOperation(
            [input, options.reference ?? input, ...(tree ? [tree.order, tree.nodes] : [])],
            (gpu) => nearestNeighbors(gpu, input, options, this.maxMatrixBytes, tree),
        );
    }

    /** All matches within an inclusive Euclidean radius, stored as sparse rows. */
    radiusNeighbors(input: GpuMatrix, options: RadiusOptions): Promise<GpuNeighborhood> {
        return this.within(input, options);
    }

    private within(input: GpuMatrix, options: RadiusOptions, tree?: PointTree) {
        return this.scope(
            [input, options.reference ?? input, ...(tree ? [tree.order, tree.nodes] : [])],
            async (gpu, keep) => {
                const result = await radiusNeighbors(gpu, input, options, this.maxMatrixBytes, tree);
                keep(result.offsets);
                if (result.indices) keep(result.indices);
                return result;
            },
        );
    }

    /** Reuse an index of an unchanged dense point matrix in this workspace. */
    async spatialIndex(points: GpuMatrix, options: SpatialIndexOptions = {}): Promise<GpuSpatialIndex> {
        const tree = await this.scope([points], async (gpu, keep) => {
            const result = await buildPointTree(gpu, points, options);
            keep(result.order);
            keep(result.nodes);
            return result;
        });
        let released = false;
        return {
            nearestNeighbors: ({ queries, k } = {}) =>
                this.nearest(queries ?? points, { reference: queries ? points : undefined, k }, tree),
            radiusNeighbors: ({ queries, radius }) =>
                this.within(queries ?? points, { reference: queries ? points : undefined, radius }, tree),
            release: () => {
                if (released) return;
                this.release(tree.order);
                this.release(tree.nodes);
                released = true;
            },
        };
    }

    /** Squared Euclidean distances for aligned rows or selected reference rows. Invalid indices give the largest finite f32. */
    squaredDistances(input: GpuMatrix, reference: GpuMatrix, indices?: GpuMatrix) {
        return squaredDistances(this, input, reference, indices);
    }

    transpose(x: GpuMatrix) {
        return transpose(this, x);
    }

    multiply(a: GpuMatrix, b: GpuMatrix) {
        return multiply(this, a, b);
    }

    /** Column reductions. Labels may be outputs from an earlier GPU pass. */
    reduce(x: GpuMatrix, op: Reduction, groups?: ReductionGroups) {
        return reduce(this, x, op, groups, this.device.limits.maxComputeWorkgroupsPerDimension);
    }
}
