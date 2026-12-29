/**
 * @module AutkComputeRender
 * Render selected pixel attributes or aggregate visibility over sampled viewpoints.
 *
 * This module defines `ComputeRender`, which triangulates render layers,
 * uploads them to WebGPU, runs a tiled visibility pass for each sampled
 * viewpoint, and writes aggregated render metrics back onto the source
 * feature collection. It also owns pipeline caching, batch sizing, and the
 * aggregation limits used for class and object visibility accumulation.
 */

/// <reference types="@webgpu/types" />

import LINE_SHADER from './shaders/render-lines.wgsl?raw';
import COUNT_SHADER from './shaders/render-count.wgsl?raw';
import FRAG_SHADER from './shaders/render-frag.wgsl?raw';
import VERT_SHADER from './shaders/render-vert.wgsl?raw';

import { renderBatchSize } from './batch';
import { bindOrder } from '../../workspace/stdlib/data/feature-order';
import { featureRows } from '../../feature-snapshot';
import { FeatureCollection } from 'geojson';

import {
    PolylineBuilder,
    polylineExpansionWGSL,
    buildingExpansionWGSL,
    LayerGeometry,
    TriangulatorBuildings,
    TriangulatorPolygons,
    computeOrigin,
    resolveRenderLayerType,
    ensureAutkIds,
    type IdentifiedCollection,
    type AutkId,
} from '@urban-toolkit/autk-core';

import type { RenderAggregation, RenderLayer, RenderPipelineParams } from '../types';

import { GpuPipeline } from '../../workspace/runtime/gpu-pipeline';
import { internal, type GpuWorkspace, type GpuMatrix } from '../../workspace/workspace';

import type {
    CachedCountPipeline,
    CachedRenderPipeline,
    CountBuffers,
    GpuFeatureDraw,
    LayerFeatureMeta,
    LayerMeshData,
    RenderMetadata,
    RenderObject,
    RenderObjectMetric,
} from './types';

import { buildCameraMatrices, eyeOrigin, resolveRenderViewpoints } from './viewpoint';

import {
    preparePixels,
    renderPixels,
    type PixelOutput,
    type PixelRenderParams,
    type PixelSceneInput,
    type PreparedPixelRender,
    type RenderPixels,
    type GpuRenderPixels,
} from './pixels';
import { prepareScene, type DirectionalInput, type PreparedScene, type FeatureDirectionalInput, type PackedDirectionalInput, type PreparedFeatureScene } from './directional';

/** Scalar channels stay on the device and carry their viewpoint identities. */
export interface GpuRenderResult {
    collection: IdentifiedCollection<FeatureCollection>;
    readonly classes: readonly string[];
    readonly objects: readonly RenderObject[];
    readonly sampleCounts: ReadonlyMap<AutkId, number>;
    classShare(layerType: string): Promise<GpuMatrix>;
    objectMetric(
        object: Pick<RenderObject, 'layerId' | 'autkId'>,
        metric?: 'sampleRatio' | 'visiblePixels' | 'coverage',
    ): Promise<GpuMatrix>;
    /** Release the packed storage early. Extracted channels remain available. */
    dispose(): void;
}

interface PackedRender {
    /** Class pixel shares or object visibility ratios in resolved viewpoint order. */
    output: GpuMatrix;
    collection: IdentifiedCollection<FeatureCollection>;
    columns: readonly string[];
    /** One feature reference per output column for object aggregation. */
    objects?: readonly RenderObject[];
    sampleCounts: Uint32Array;
    /** Exact per-object counts for tile-pixels aggregation. */
    visiblePixels?: GpuMatrix;
    coverage?: GpuMatrix;
}

function renderChannels(gpu: GpuWorkspace, packed: PackedRender): GpuRenderResult {
    const { collection, columns, output, visiblePixels, coverage } = packed;
    const ids = collection.features.map(f => f.autkId);
    const classes = packed.objects ? [] : columns;
    const objects = packed.objects ?? [];
    const slots = new Map<string, Map<AutkId, number>>();
    objects.forEach(({ layerId, autkId }, col) => {
        if (!slots.has(layerId)) slots.set(layerId, new Map());
        slots.get(layerId)!.set(autkId, col);
    });
    let disposed = false;
    async function channel(input: GpuMatrix, col: number) {
        if (disposed) throw new Error('Render result disposed.');
        const { rows, cols, kind } = input;
        return bindOrder(await gpu.map({
            inputs: [input], rows, cols: 1, kind, body: `return x0[row * ${cols}u + ${col}u];`,
        }), ids);
    }
    return {
        collection,
        classes: Object.freeze(classes),
        objects: Object.freeze(objects.map(object => Object.freeze(object))),
        sampleCounts: new Map(ids.map((id, i) => [id, packed.sampleCounts[i]])),
        async classShare(layerType) {
            const col = classes.indexOf(layerType);
            if (col < 0) throw new Error('Unknown render class.');
            return channel(output, col);
        },
        async objectMetric({ layerId, autkId }, metric = 'sampleRatio') {
            const col = slots.get(layerId)?.get(autkId);
            if (col === undefined) throw new Error('Unknown render object.');
            const input = metric === 'sampleRatio' ? output : metric === 'visiblePixels' ? visiblePixels :
                metric === 'coverage' ? coverage : undefined;
            if (!input) throw new Error('Requested render metric is unavailable.');
            return channel(input, col);
        },
        dispose() {
            if (disposed) return;
            disposed = true;
            for (const matrix of [output, visiblePixels, coverage]) if (matrix) gpu.release(matrix);
        },
    };
}

const ENCODED_LAYER_TYPE_BYTE_COUNT = 1;
const ENCODED_OBJECT_ID_BYTE_COUNT = 2;
const MAX_ENCODED_LAYER_TYPE_COUNT = (1 << (ENCODED_LAYER_TYPE_BYTE_COUNT * 8)) - 1;
const MAX_ENCODED_OBJECT_ID_COUNT = (1 << (ENCODED_OBJECT_ID_BYTE_COUNT * 8)) - 1;
const ENCODED_BYTE_MASK = 0xff;
const OBJECT_VISIBILITY_COUNT_BYTES_PER_ENTRY = Uint32Array.BYTES_PER_ELEMENT;
const MAX_CPU_OBJECT_VISIBILITY_ACCUMULATION_BYTES = 256 * 1024 * 1024;

/**
 * Computes render-derived metrics for a feature collection.
 *
 * `ComputeRender` coordinates triangulation, GPU upload, batched render and
 * count passes, and aggregation into GPU matrices or feature properties. The class
 * caches device-scoped pipelines and enforces the supported limits for class
 * and object aggregation.
 */
export class ComputeRender extends GpuPipeline {
    /** Reuse a mesh across camera views or directional measurements. */
    prepare(input: PixelSceneInput): Promise<PreparedPixelRender>;
    prepare(input: FeatureDirectionalInput): Promise<PreparedFeatureScene>;
    prepare(input: PackedDirectionalInput): Promise<PreparedScene>;
    prepare(input: DirectionalInput): Promise<PreparedFeatureScene | PreparedScene>;
    prepare(input: PixelSceneInput | DirectionalInput) {
        if (input.mode === 'pixels') return preparePixels(input);
        if (input.mode !== undefined && input.mode !== 'directional')
            return Promise.reject(new Error('Expected pixels or directional render mode.'));
        return prepareScene(input);
    }

    private linePipelines = new WeakMap<GPUDevice, Map<number, GPUComputePipeline>>();
    /** Cached render pipeline per GPU device. */
    private renderPipelineCache = new WeakMap<GPUDevice, CachedRenderPipeline>();
    /** Cached count pipeline per GPU device. */
    private countPipelineCache = new WeakMap<GPUDevice, CachedCountPipeline>();

    /** Render selected pixel attributes as typed arrays. */
    run<const O extends PixelOutput>(params: PixelRenderParams<O>): Promise<RenderPixels<O>>;
    /**
     * Samples viewpoints, renders layers via GPU, and aggregates visibility metrics.
     *
     * @param params Render pipeline parameters.
     * @returns A copied collection with per-feature render metrics at `feature.properties.compute.render`.
     * @throws If a layer is missing, ambiguous, unsupported or produces no triangles, `coordinateOrigin` or `viewpoints.samples` is invalid, `tileSize` is not a positive integer multiple of 8, or layer/object limits are exceeded.
     * @throws If the GPU rejects setup or a render/count pass; the message includes the GPU error type and message.
     * @example
     * const render = new ComputeRender();
     * const result = await render.run({
     *   layers: [{ id: 'buildings', collection: fc, type: 'buildings' }],
     *   viewpoints: { collection: vpFC, strategy: { type: 'centroid' } },
     *   aggregation: { type: 'classes' },
     * });
     */
    run(params: RenderPipelineParams): Promise<IdentifiedCollection<FeatureCollection>>;
    async run(params: RenderPipelineParams | PixelRenderParams) {
        if (!('aggregation' in params)) return renderPixels(params);
        return this.execute(params);
    }

    /** Keep the requested channels or visibility matrix in the workspace. */
    runGpu<const O extends PixelOutput>(gpu: GpuWorkspace, params: PixelRenderParams<O>): Promise<GpuRenderPixels<O>>;
    runGpu(gpu: GpuWorkspace, params: RenderPipelineParams): Promise<GpuRenderResult>;
    runGpu(gpu: GpuWorkspace, params: RenderPipelineParams | PixelRenderParams) {
        if (!('aggregation' in params)) return renderPixels(params, gpu);
        return gpu[internal]().scope([], async (child, keep) => {
            const result = await this.execute(params, child);
            keep(result.output);
            if (result.visiblePixels) keep(result.visiblePixels);
            if (result.coverage) keep(result.coverage);
            return renderChannels(gpu, result);
        });
    }

    private execute(params: RenderPipelineParams): Promise<IdentifiedCollection<FeatureCollection>>;
    private execute(params: RenderPipelineParams, gpu: GpuWorkspace): Promise<PackedRender>;
    private async execute(
        params: RenderPipelineParams,
        gpu?: GpuWorkspace,
    ): Promise<IdentifiedCollection<FeatureCollection> | PackedRender> {
        if (params.output && (params.output.length !== 1 || params.output[0] !== 'featureId'))
            throw new Error('Viewpoint aggregation only supports featureId output.');
        const { layers, viewpoints, aggregation, camera, tileSize = 64 } = params;
        if (
            params.coordinateOrigin &&
            (params.coordinateOrigin.length !== 2 || !params.coordinateOrigin.every(Number.isFinite))
        ) {
            throw new Error('ComputeRender: coordinateOrigin must contain two finite coordinates.');
        }
        const fov = camera?.fov ?? 90;
        const near = camera?.clip?.near ?? 1;
        const far = camera?.clip?.far ?? 5000;

        if (layers.length === 0) {
            throw new Error('ComputeRender: at least one layer is required.');
        }
        if (!Number.isSafeInteger(tileSize) || tileSize <= 0 || tileSize % 8 !== 0) {
            throw new Error('ComputeRender: tileSize must be a positive integer multiple of 8.');
        }

        const resolvedViewpoints = resolveRenderViewpoints(viewpoints);
        const resolvedCollection = structuredClone(resolvedViewpoints.collection);
        const sampleRows = featureRows(resolvedCollection.features);
        const samples = resolvedViewpoints.samples;
        const sampleCount = samples.length;

        const origin = params.coordinateOrigin ?? (viewpoints.samples ? eyeOrigin(samples) : computeOrigin(resolvedCollection));
        const layerMeshes = layers.map((layer, index) => this.triangulateLayer(layer, origin, index));
        const metadata = this.buildRenderMetadata(
            layerMeshes.map((mesh) => mesh.layer),
            aggregation,
        );
        if (metadata.flags & 8 && (tileSize ** 2 > 0xffffffff || !Number.isSafeInteger(tileSize ** 2 * sampleCount))) {
            throw new Error('Pixel coverage exceeds counter precision.');
        }
        const rows = resolvedCollection.features.length;
        const columns = metadata.includeObjects ? metadata.objectKeys : metadata.layerTypes;
        const cols = columns.length;
        const sampleCounts = new Uint32Array(rows);
        for (const sample of samples) sampleCounts[sampleRows.get(sample.autkId)!]++;
        const coverage = Boolean(metadata.flags & 8);
        const stride = coverage ? 2 : 1;
        if (!gpu && !sampleCount) {
            return this.applyAggregation(resolvedCollection, sampleCounts, metadata, new Uint32Array(0), tileSize);
        }
        if (gpu && (!rows || !cols)) throw new Error('A GPU visibility matrix requires viewpoints and columns.');
        if (
            gpu &&
            (metadata.includeClasses || coverage) &&
            sampleCounts.some((count) => count * tileSize ** 2 > 0xffffffff)
        )
            throw new Error('GPU pixel totals exceed u32 counter precision.');

        const cameras = buildCameraMatrices(samples, origin, fov, near, far);
        const device = await this.getDevice();
        const alignment = device.limits.minUniformBufferOffsetAlignment;
        const cameraStride = Math.max(64, alignment);
        this.validateAggregationBufferSizes(device, rows, metadata);
        if (!gpu) this.validateObjectAggregationCpuBufferSize(rows, metadata);
        // Host batches can be merged in double precision even when the entire dense
        // result would exceed one GPU binding or a per-viewpoint pixel counter.
        const maxBatchSize = Math.min(
            this.computeMaxBatchSize(device, tileSize, cameraStride, metadata),
            Math.floor(device.limits.maxStorageBufferBindingSize / (4 * cols * stride)),
            coverage || metadata.includeClasses ? Math.floor(0xffffffff / tileSize ** 2) : Infinity,
        );
        if (maxBatchSize < 1) throw new Error('A render batch exceeds GPU storage or pixel counter limits.');
        const counters = gpu ? await gpu.zeros(rows, cols * stride, 'u32') : undefined;
        const destination = gpu && counters ? gpu[internal]().storage(counters, device) : undefined;
        const totals =
            metadata.includeClasses && !gpu && sampleCounts.some((n) => n * tileSize ** 2 > 0xffffffff)
                ? new Float64Array(rows * cols)
                : new Uint32Array(gpu ? 0 : rows * cols);
        const objectPixels = coverage && !gpu ? new Float64Array(totals.length) : undefined;
        const createdBuffers: GPUBuffer[] = [];

        try {
            const { draws, batchSize, renderPipeline, camBGL, countPipeline, countBGL, idBGs } = await this.submitInErrorScopes(
                device,
                'ComputeRender',
                () => {
                    const draws = metadata.includeObjects
                        ? layerMeshes.flatMap((entry) =>
                              this.uploadLayerToGpu(
                                  device,
                                  entry,
                                  metadata.featureMetaByLayer[entry.layerIndex],
                                  createdBuffers,
                              ),
                          )
                        : layerMeshes.flatMap((entry) =>
                              this.uploadMergedLayerToGpu(
                                  device,
                                  entry,
                                  metadata.layerTypeIndexByLayer[entry.layerIndex] ?? 0,
                                  createdBuffers,
                              ),
                          );
                    const triangles = draws.reduce((sum, draw) => sum + draw.indexCount / 3, 0);
                    const batchSize = renderBatchSize(maxBatchSize, draws.length, triangles);
                    const { renderPipeline, camBGL, idBGL } = this.getRenderPipeline(device);
                    const { countPipeline, countBGL } = this.getCountPipeline(device);
                    const idBGs = draws.map((draw) =>
                        device.createBindGroup({
                            layout: idBGL,
                            entries: [{ binding: 0, resource: { buffer: draw.idBuf } }],
                        }),
                    );
                    return { draws, batchSize, renderPipeline, camBGL, countPipeline, countBGL, idBGs };
                },
            );

            for (let batchStart = 0; batchStart < sampleCount; batchStart += batchSize) {
                const batchSamples = samples.slice(batchStart, Math.min(sampleCount, batchStart + batchSize));
                const batchCount = batchSamples.length;
                const batchGridSize = Math.ceil(Math.sqrt(batchCount));
                const texSize = batchGridSize * tileSize;
                const batchCameraData = cameras.subarray(batchStart * 16, (batchStart + batchCount) * 16);

                const batchResources: (GPUBuffer | GPUTexture)[] = [];
                try {
                    const indices = batchSamples.map((sample) => sampleRows.get(sample.autkId)!);
                    gpu?.[internal]().signal?.throwIfAborted();
                    const sources = destination ? [] : [...new Set(indices)];
                    const local = new Map(sources.map((row, i) => [row, i]));
                    const mapping = destination
                        ? Uint32Array.from(indices)
                        : Uint32Array.from(indices, (row) => local.get(row)!);
                    const stage = await this.submitInErrorScopes(device, 'ComputeRender', () => {
                        const tileTexture = this.createTileTexture(device, texSize);
                        batchResources.push(tileTexture);
                        const depthTexture = this.createDepthTexture(device, texSize);
                        batchResources.push(depthTexture);
                        const cameraBuf = this.buildCameraBuffer(
                            device,
                            batchCameraData,
                            batchCount,
                            alignment,
                        ).cameraBuf;
                        batchResources.push(cameraBuf);
                        const countBuffers = this.buildCountBuffers(
                            device,
                            (destination ? rows : sources.length) * cols * stride * 4,
                            batchCount,
                            batchGridSize,
                            tileSize,
                            mapping,
                            metadata,
                            batchResources,
                            destination,
                        );
                        const tileView = tileTexture.createView();
                        const depthView = depthTexture.createView();
                        const countBG = this.buildCountBindGroup(device, countBGL, tileView, countBuffers);
                        const camBG = device.createBindGroup({
                            layout: camBGL,
                            entries: [{ binding: 0, resource: { buffer: cameraBuf, offset: 0, size: 64 } }],
                        });

                        const encoder = device.createCommandEncoder();
                        this.encodeRenderPass(
                            encoder,
                            batchCount,
                            batchGridSize,
                            tileSize,
                            tileView,
                            depthView,
                            renderPipeline,
                            camBG,
                            cameraStride,
                            draws,
                            idBGs,
                        );
                        this.encodeCountPass(encoder, countPipeline, countBG, tileSize, batchCount);

                        let readback: GPUBuffer | undefined;
                        if (!destination) {
                            readback = this.createStagingBuffer(device, countBuffers.totalsSize);
                            batchResources.push(readback);
                            encoder.copyBufferToBuffer(countBuffers.totalsBuf, 0, readback, 0, countBuffers.totalsSize);
                        }
                        device.queue.submit([encoder.finish()]);
                        return readback;
                    });

                    if (stage) {
                        const counts = await this.mapReadBuffer(stage, Uint32Array);
                        sources.forEach((source, i) => {
                            for (let col = 0; col < cols; ++col) {
                                const slot = (i * cols + col) * stride;
                                totals[source * cols + col] += counts[slot];
                                if (objectPixels) objectPixels[source * cols + col] += counts[slot + 1];
                            }
                        });
                    }
                } finally {
                    for (const resource of batchResources) resource.destroy();
                }
            }

            if (gpu && counters) {
                const samplesPerRow = await gpu.upload(sampleCounts);
                const fraction = (offset: number, pixels: number) =>
                    gpu.map({
                        inputs: [counters, samplesPerRow],
                        rows,
                        cols,
                        body: `return f32(x0[i*${stride}u+${offset}u])/(f32(max(1u,x1[row]))*${pixels}.0);`,
                    });
                const result: PackedRender = {
                    collection: resolvedCollection,
                    columns,
                    objects: metadata.includeObjects ? metadata.objects : undefined,
                    sampleCounts,
                    output: await fraction(0, metadata.includeClasses ? tileSize ** 2 : 1),
                };
                if (coverage) {
                    result.visiblePixels = await gpu.map({
                        inputs: [counters],
                        rows,
                        cols,
                        kind: 'u32',
                        body: 'return x0[i*2u+1u];',
                    });
                    result.coverage = await fraction(1, tileSize ** 2);
                }
                return result;
            }
            return this.applyAggregation(resolvedCollection, sampleCounts, metadata, totals, tileSize, objectPixels);
        } catch (error) {
            // A rejected pipeline must not poison later runs on the shared device.
            this.linePipelines.delete(device);
            this.renderPipelineCache.delete(device);
            this.countPipelineCache.delete(device);
            throw error;
        } finally {
            for (const buffer of createdBuffers) {
                buffer.destroy();
            }
        }
    }

    /**
     * Computes the largest sample batch supported by the current device.
     *
     * The batch size is constrained by tile texture dimensions, uniform-buffer
     * capacity, storage-buffer limits, and compute workgroup limits. Object
     * aggregation adds an additional storage-buffer bound.
     */
    private computeMaxBatchSize(
        device: GPUDevice,
        tileSize: number,
        cameraStride: number,
        metadata: RenderMetadata,
    ): number {
        const tilesPerSide = Math.floor(device.limits.maxTextureDimension2D / tileSize);
        const byTexture = tilesPerSide * tilesPerSide;
        const byCamera = Math.floor(device.limits.maxBufferSize / cameraStride);
        const bySampleSources = Math.floor(device.limits.maxStorageBufferBindingSize / 4);
        const byWorkgroups = device.limits.maxComputeWorkgroupsPerDimension;
        const objectStride = metadata.includeObjects ? Math.max(1, metadata.objectKeys.length) * 4 : 4;
        const byObjects = metadata.includeObjects
            ? Math.floor(device.limits.maxStorageBufferBindingSize / objectStride)
            : Number.MAX_SAFE_INTEGER;

        const batchSize = Math.min(byTexture, byCamera, bySampleSources, byWorkgroups, byObjects);
        if (batchSize < 1) {
            throw new Error('ComputeRender: tileSize exceeds WebGPU device limits.');
        }
        return batchSize;
    }

    /**
     * Ensures class aggregation fits within the device storage-buffer limit.
     *
     * Object totals use compact host batches or a workspace-owned dense matrix.
     */
    private validateAggregationBufferSizes(device: GPUDevice, collectionCount: number, metadata: RenderMetadata): void {
        if (!metadata.includeClasses) {
            return;
        }

        const totalsBufferSize = collectionCount * metadata.layerTypes.length * 4;
        if (totalsBufferSize > device.limits.maxStorageBufferBindingSize) {
            throw new Error(
                `RenderPipeline: class aggregation requires ${totalsBufferSize} bytes, exceeding maxStorageBufferBindingSize ${device.limits.maxStorageBufferBindingSize}.`,
            );
        }
    }

    /**
     * Ensures object visibility accumulation fits within the supported CPU budget.
     */
    private validateObjectAggregationCpuBufferSize(collectionCount: number, metadata: RenderMetadata): void {
        if (!metadata.includeObjects) {
            return;
        }

        const requiredBytes =
            collectionCount *
            metadata.objectKeys.length *
            (OBJECT_VISIBILITY_COUNT_BYTES_PER_ENTRY + (metadata.flags & 8 ? Float64Array.BYTES_PER_ELEMENT : 0));
        if (requiredBytes > MAX_CPU_OBJECT_VISIBILITY_ACCUMULATION_BYTES) {
            throw new Error(
                `ComputeRender: object aggregation requires ${requiredBytes} bytes on the CPU, exceeding the supported accumulation limit of ${MAX_CPU_OBJECT_VISIBILITY_ACCUMULATION_BYTES} bytes.`,
            );
        }
    }

    /**
     * Resolves aggregation metadata for the current layer set.
     *
     * This collects the distinct layer types used for class aggregation,
     * prepares object keys and per-feature lookup metadata when object
     * visibility is requested, and encodes the flags consumed by the GPU
     * count pass.
     */
    private buildRenderMetadata(layers: LayerMeshData['layer'][], aggregation: RenderAggregation): RenderMetadata {
        const layerTypes: string[] = [];
        const layerTypeIndexById = new Map<string, number>();
        const layerTypeIndexByLayer: number[] = [];
        const objectKeys: string[] = [];
        const objects: RenderObject[] = [];
        const featureMetaByLayer: Map<AutkId, LayerFeatureMeta>[] = [];

        const includeClasses = aggregation.type === 'classes';
        const includeObjects = aggregation.type === 'objects';
        const includeBackgroundLayerType = aggregation.type === 'classes' && Boolean(aggregation.includeBackground);
        const seenLayerIds = includeObjects ? new Set<string>() : null;

        layers.forEach((layer) => {
            const layerClass = layer.countAs ?? layer.type;
            let layerTypeIndex = layerTypeIndexById.get(layerClass);
            if (layerTypeIndex === undefined) {
                layerTypeIndex = layerTypes.length;
                layerTypes.push(layerClass);
                layerTypeIndexById.set(layerClass, layerTypeIndex);
            }

            layerTypeIndexByLayer.push(layerTypeIndex);
            if (includeObjects) {
                if (layer.id.length === 0) {
                    throw new Error('ComputeRender: layer id must be non-empty when object aggregation is enabled.');
                }
                if (seenLayerIds?.has(layer.id)) {
                    throw new Error(
                        `ComputeRender: duplicate layer id "${layer.id}" is not allowed for object aggregation.`,
                    );
                }
                seenLayerIds?.add(layer.id);

                const identities = ensureAutkIds(layer.collection);
                const seenObjectKeys = layer.objectIdProperty ? new Set<string>() : null;
                const featureMeta = new Map<AutkId, LayerFeatureMeta>();
                for (const feature of identities.features) {
                    const rawId = layer.objectIdProperty ? feature.properties?.[layer.objectIdProperty] : undefined;
                    const objectId = String(rawId ?? feature.autkId);
                    const objectKey = this.buildObjectKey(layer.id, objectId);

                    if (seenObjectKeys?.has(objectKey)) {
                        throw new Error(
                            `ComputeRender: duplicate ${layer.objectIdProperty} value "${String(rawId)}" in layer "${layer.id}" is not allowed for object aggregation.`,
                        );
                    }
                    seenObjectKeys?.add(objectKey);

                    const objectIndex = objectKeys.length;
                    objectKeys.push(objectKey);
                    objects.push({ layerId: layer.id, autkId: feature.autkId, objectId });
                    featureMeta.set(feature.autkId, { layerTypeIndex, objectIndex });
                }
                featureMetaByLayer.push(featureMeta);
            } else {
                ensureAutkIds(layer.collection);
                featureMetaByLayer.push(new Map());
            }
        });

        if (includeBackgroundLayerType) {
            const backgroundLayerType = aggregation.backgroundLayerType ?? 'background';
            if (layerTypeIndexById.has(backgroundLayerType)) {
                const field = layers.some((layer) => layer.countAs === backgroundLayerType) ? 'countAs' : 'type';
                throw new Error(
                    `ComputeRender: backgroundLayerType "${backgroundLayerType}" must not match a rendered layer ${field} when class aggregation includes background.`,
                );
            }
            layerTypes.push(backgroundLayerType);
        }

        if (includeClasses && layerTypes.length > MAX_ENCODED_LAYER_TYPE_COUNT) {
            throw new Error(
                `ComputeRender: class aggregation supports at most ${MAX_ENCODED_LAYER_TYPE_COUNT} classes, including the background. Give some layers the same countAs.`,
            );
        }

        let flags = 0;
        if (includeClasses) flags |= 1;
        if (includeObjects) flags |= 2;
        if (includeBackgroundLayerType) flags |= 4;
        if (aggregation.type === 'objects' && aggregation.coverage === 'tile-pixels') flags |= 8;

        if (includeObjects && objectKeys.length > MAX_ENCODED_OBJECT_ID_COUNT) {
            throw new Error(
                `ComputeRender: object visibility currently supports at most ${MAX_ENCODED_OBJECT_ID_COUNT} objects.`,
            );
        }

        return {
            layerTypes,
            objectKeys,
            objects,
            layerTypeIndexByLayer,
            featureMetaByLayer,
            includeClasses,
            includeObjects,
            flags,
        };
    }

    /**
     * Triangulates a render layer into mesh data relative to the shared origin.
     *
     * Resolve the type once so draws and aggregation use the same class.
     */
    private triangulateLayer(input: RenderLayer, origin: [number, number], layerIndex: number): LayerMeshData {
        const type = resolveRenderLayerType(input.collection, input.id, 'compute', input.type);
        const layer = { ...input, type };
        let geometries: LayerGeometry[];
        let lines: LayerMeshData['lines'];
        let components: LayerMeshData['components'];
        switch (type) {
            case 'buildings': {
                const scale = Math.fround(layer.buildingHeightScale ?? 1);
                if (!Number.isFinite(scale) || scale <= 0) {
                    throw new Error(
                        `ComputeRender: layer "${layer.id}" requires a positive finite buildingHeightScale.`,
                    );
                }
                const packed = TriangulatorBuildings.buildPackedMesh(layer.collection, origin, false, layer.id, undefined, layer.crs);
                geometries = [packed.geometry];
                components = packed.components;
                break;
            }
            case 'polygons':
            case 'surface':
            case 'water':
            case 'parks':
                [geometries, components] = TriangulatorPolygons.buildMesh(layer.collection, origin, layer.id, true);
                break;
            case 'roads':
            case 'polylines':
                if (
                    layer.polylinesWidth !== undefined &&
                    (!Number.isFinite(layer.polylinesWidth) || layer.polylinesWidth <= 0)
                ) {
                    throw new Error(`ComputeRender: layer "${layer.id}" requires a positive finite polylinesWidth.`);
                }
                lines = PolylineBuilder.build(layer.collection, origin, layer.id, type, true);
                components = lines.components;
                geometries = lines.geometry;
                break;
            default:
                throw new Error(
                    `ComputeRender: layer "${layer.id}" has unsupported layer type "${type}". ` +
                        'Use polygons, polylines, buildings, roads, parks, water or surface.',
                );
        }

        if (!geometries.some((chunk) => (chunk.indices?.length ?? 0) >= 3)) {
            throw new Error(
                `ComputeRender: layer "${layer.id}" produced an empty ${type} mesh from ` +
                    `${layer.collection.features.length} feature(s). Check the geometry and layer type` +
                    (type === 'buildings' ? ' and supply valid building heights.' : '.'),
            );
        }
        return { geometries, layer, layerIndex, lines, components };
    }

    /** Expand once per layer, then reuse the same XYZ buffer across all sampled views. */
    private expandLines(device: GPUDevice, mesh: LayerMeshData, created: GPUBuffer[]): GPUBuffer {
        const lines = mesh.lines!;
        const count = lines.components.reduce((sum, c) => sum + c.nPoints, 0) / 5;
        const stride = lines.attributes.length / (4 * count);
        const nodes = new Float32Array(count * 4);
        let offset = 0;
        const xy = lines.geometry[0].position;
        let cursor = 0;
        for (const [component, range] of lines.components.entries()) {
            const end = cursor + range.nPoints * 2;
            for (; cursor < end; cursor += 10) {
                nodes[offset++] = xy[cursor];
                nodes[offset++] = xy[cursor + 1];
                nodes[offset++] = lines.widths[component];
                nodes[offset++] = mesh.layer.polylinesWidth ?? 0;
            }
        }
        let cache = this.linePipelines.get(device);
        if (!cache) this.linePipelines.set(device, (cache = new Map()));
        let pipeline = cache.get(stride);
        if (!pipeline) {
            pipeline = device.createComputePipeline({
                layout: 'auto',
                compute: {
                    module: device.createShaderModule({ code: polylineExpansionWGSL + '\n' + LINE_SHADER }),
                    entryPoint: 'expandLines',
                    constants: { nodeStride: stride },
                },
            });
            cache.set(stride, pipeline);
        }
        // Bind aligned slices so a layer can exceed the storage binding limit.
        // The largest record is five tightly packed XYZ vertices per node.
        const sizes = [16, stride * 16, 5 * 12];
        const limits = device.limits;
        const alignment = limits.minStorageBufferOffsetAlignment;
        const capacity = Math.min(
            Math.floor(limits.maxStorageBufferBindingSize / sizes[2]),
            limits.maxComputeWorkgroupsPerDimension * 64,
        );
        const batch = Math.floor(capacity / alignment) * alignment;
        if (batch === 0 || count * sizes[2] > limits.maxBufferSize) {
            throw new Error(`ComputeRender: line geometry for layer "${mesh.layer.id}" exceeds WebGPU buffer limits.`);
        }
        const output = this.createBuffer(device, count * sizes[2], GPUBufferUsage.STORAGE | GPUBufferUsage.VERTEX);
        created.push(output);
        const inputs: GPUBuffer[] = [];
        try {
            for (const data of [nodes, lines.attributes]) {
                inputs.push(
                    this.createBuffer(device, data.byteLength, GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST, data),
                );
            }
            const encoder = device.createCommandEncoder();
            const pass = encoder.beginComputePass();
            pass.setPipeline(pipeline);
            for (let first = 0; first < count; first += batch) {
                const length = Math.min(batch, count - first);
                const entries = [...inputs, output].map((buffer, binding) => ({
                    binding,
                    resource: { buffer, offset: first * sizes[binding], size: length * sizes[binding] },
                }));
                pass.setBindGroup(0, device.createBindGroup({ layout: pipeline.getBindGroupLayout(0), entries }));
                pass.dispatchWorkgroups(Math.ceil(length / 64));
            }
            pass.end();
            device.queue.submit([encoder.finish()]);
        } finally {
            for (const input of inputs) input.destroy();
        }
        return output;
    }

    private uploadLayerToGpu(device: GPUDevice, mesh: LayerMeshData, meta: Map<AutkId, LayerFeatureMeta>, created: GPUBuffer[]) {
        return this.uploadGeometry(device, mesh, created, meta);
    }

    private uploadMergedLayerToGpu(device: GPUDevice, mesh: LayerMeshData, layerType: number, created: GPUBuffer[]) {
        return this.uploadGeometry(device, mesh, created, undefined, layerType);
    }

    /** Class and object aggregation share geometry. Object draws select contiguous index ranges. */
    private uploadGeometry(
        device: GPUDevice,
        mesh: LayerMeshData,
        created: GPUBuffer[],
        meta?: Map<AutkId, LayerFeatureMeta>,
        layerType = 0,
    ): GpuFeatureDraw[] {
        const ranges: { autkId: AutkId | undefined; firstIndex: number; indexCount: number }[] = [];
        let total = 0;
        const append = (autkId: AutkId | undefined, count: number, chunk: number) => {
            if (!count) return;
            if (meta && (autkId === undefined || !meta.has(autkId))) {
                throw new Error(
                    `ComputeRender: invalid mesh autkId in layer "${mesh.layer.id}", chunk ${chunk}.`,
                );
            }
            const owner = meta ? autkId : undefined;
            const last = ranges[ranges.length - 1];
            if (last && last.autkId === owner) last.indexCount += count;
            else ranges.push({ autkId: owner, firstIndex: total, indexCount: count });
            total += count;
        };
        let positions: Float32Array | undefined;
        let indices: Uint32Array;
        if (mesh.components) {
            const source = mesh.geometries[0].position;
            if (mesh.layer.type === 'buildings') positions = source;
            else if (!mesh.lines) {
                positions = new Float32Array((source.length / 2) * 3);
                for (let i = 0, j = 0; i < source.length; i += 2, j += 3) {
                    positions[j] = source[i];
                    positions[j + 1] = source[i + 1];
                }
            }
            indices = mesh.geometries[0].indices!;
            mesh.components.forEach((c, i) => append(c.autkId, c.nTriangles * 3, i));
            if (total !== indices.length) throw new Error(`Invalid component ranges for layer "${mesh.layer.id}".`);
        } else {
            const dimension = mesh.layer.type === 'buildings' ? 3 : 2;
            let vertices = 0;
            for (const [chunk, g] of mesh.geometries.entries()) {
                if (!g.indices?.length) continue;
                if (g.position.length % dimension !== 0) {
                    throw new Error(
                        `ComputeRender: layer '${mesh.layer.id}' has invalid position data for ${dimension}D geometry.`,
                    );
                }
                append(g.autkId, g.indices.length, chunk);
                vertices += g.position.length / dimension;
            }
            if (!mesh.lines) positions = new Float32Array(vertices * 3);
            indices = new Uint32Array(total);
            let vertex = 0;
            let index = 0;
            for (const g of mesh.geometries) {
                if (!g.indices?.length) continue;
                if (positions && dimension === 3) positions.set(g.position, vertex * 3);
                else if (positions) {
                    for (let i = 0, j = vertex * 3; i < g.position.length; i += 2, j += 3) {
                        positions[j] = g.position[i];
                        positions[j + 1] = g.position[i + 1];
                    }
                }
                for (let i = 0; i < g.indices.length; i++) indices[index++] = g.indices[i] + vertex;
                vertex += g.position.length / dimension;
            }
        }
        if (!total) return [];
        const upload = (data: ArrayBufferView, usage: GPUFlagsConstant) => {
            const buffer = this.createBuffer(device, data.byteLength, usage | GPUBufferUsage.COPY_DST, data);
            created.push(buffer);
            return buffer;
        };
        const vBuf = positions ? upload(positions, GPUBufferUsage.VERTEX) : this.expandLines(device, mesh, created);
        const iBuf = upload(indices, GPUBufferUsage.INDEX);
        return ranges.map(({ autkId, firstIndex, indexCount }) => {
            const ids = autkId === undefined ? undefined : meta?.get(autkId);
            const idBuf = upload(
                this.encodeIds(
                    ids?.layerTypeIndex ?? layerType,
                    ids?.objectIndex ?? 0,
                    mesh.layer.type === 'buildings' ? mesh.layer.buildingHeightScale : undefined,
                ),
                GPUBufferUsage.UNIFORM,
            );
            return { vBuf, iBuf, firstIndex, indexCount, idBuf };
        });
    }

    /**
     * Encodes layer and object identifiers for shader consumption.
     */
    private encodeIds(layerTypeIndex: number, objectIndex: number, heightScale = 1): Float32Array {
        const encodedObject = objectIndex + 1;
        const low = encodedObject & ENCODED_BYTE_MASK;
        const high = (encodedObject >> 8) & ENCODED_BYTE_MASK;
        return new Float32Array([
            (layerTypeIndex + 1) / MAX_ENCODED_LAYER_TYPE_COUNT,
            low / ENCODED_BYTE_MASK,
            high / ENCODED_BYTE_MASK,
            heightScale,
        ]);
    }

    /**
     * Builds a stable object key from the layer id and source object id.
     */
    private buildObjectKey(layerId: string, rawObjectId: unknown): string {
        return `${encodeURIComponent(layerId)}:${encodeURIComponent(String(rawObjectId))}`;
    }

    /**
     * Creates the shared color attachment used by tiled render sampling.
     */
    private createTileTexture(device: GPUDevice, texSize: number): GPUTexture {
        return device.createTexture({
            size: [texSize, texSize],
            format: 'rgba8unorm',
            usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
        });
    }

    /**
     * Creates the depth attachment used by tiled render sampling.
     */
    private createDepthTexture(device: GPUDevice, texSize: number): GPUTexture {
        return device.createTexture({
            size: [texSize, texSize],
            format: 'depth24plus',
            usage: GPUTextureUsage.RENDER_ATTACHMENT,
        });
    }

    /**
     * Packs per-sample camera matrices into a uniform buffer.
     */
    private buildCameraBuffer(
        device: GPUDevice,
        cameras: Float32Array,
        sampleCount: number,
        alignment: number,
    ): { cameraBuf: GPUBuffer; cameraStride: number } {
        const cameraStride = Math.max(64, alignment);
        const raw = new ArrayBuffer(sampleCount * cameraStride);
        for (let i = 0; i < sampleCount; i++) {
            new Float32Array(raw, i * cameraStride, 16).set(cameras.subarray(i * 16, i * 16 + 16));
        }
        const cameraBuf = this.createBuffer(
            device,
            sampleCount * cameraStride,
            GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
            new Uint8Array(raw),
        );
        return { cameraBuf, cameraStride };
    }

    /**
     * Allocates the storage and uniform buffers required by the count pass.
     */
    private buildCountBuffers(
        device: GPUDevice,
        totalsSize: number,
        sampleCount: number,
        gridSize: number,
        tileSize: number,
        sampleSources: Uint32Array,
        metadata: RenderMetadata,
        resources: (GPUBuffer | GPUTexture)[],
        destination?: GPUBuffer,
    ): CountBuffers {
        const objectSize = metadata.includeObjects ? sampleCount * metadata.objectKeys.length * 4 : 0;
        const totalsBuf =
            destination ??
            device.createBuffer({
                size: Math.max(4, totalsSize),
                usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC,
            });
        if (!destination) resources.push(totalsBuf);
        const objectBuf = device.createBuffer({
            size: Math.max(4, objectSize),
            usage: GPUBufferUsage.STORAGE,
        });
        resources.push(objectBuf);
        const sampleSourcesBuf = this.createBuffer(
            device,
            sampleSources.byteLength,
            GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
            sampleSources,
        );
        resources.push(sampleSourcesBuf);

        const paramsData = new ArrayBuffer(32);
        const pv = new DataView(paramsData);
        pv.setUint32(0, gridSize, true);
        pv.setUint32(4, tileSize, true);
        pv.setUint32(8, sampleCount, true);
        pv.setUint32(12, metadata.layerTypes.length, true);
        pv.setUint32(16, metadata.objectKeys.length, true);
        pv.setUint32(20, metadata.flags, true);
        const paramsBuf = this.createBuffer(
            device,
            32,
            GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
            new Uint8Array(paramsData),
        );
        resources.push(paramsBuf);

        return {
            totalsBuf,
            objectBuf,
            sampleSourcesBuf,
            paramsBuf,
            totalsSize,
        };
    }

    /**
     * Builds the render pipeline used to rasterize each sampled viewport.
     */
    private buildRenderPipeline(device: GPUDevice): {
        renderPipeline: GPURenderPipeline;
        camBGL: GPUBindGroupLayout;
        idBGL: GPUBindGroupLayout;
    } {
        const camBGL = device.createBindGroupLayout({
            entries: [
                {
                    binding: 0,
                    visibility: GPUShaderStage.VERTEX,
                    buffer: { type: 'uniform', hasDynamicOffset: true, minBindingSize: 64 },
                },
            ],
        });
        const idBGL = device.createBindGroupLayout({
            entries: [
                {
                    binding: 0,
                    visibility: GPUShaderStage.FRAGMENT | GPUShaderStage.VERTEX,
                    buffer: { type: 'uniform', minBindingSize: 16 },
                },
            ],
        });

        const renderPipeline = device.createRenderPipeline({
            layout: device.createPipelineLayout({ bindGroupLayouts: [camBGL, idBGL] }),
            vertex: {
                module: device.createShaderModule({ code: buildingExpansionWGSL + VERT_SHADER }),
                entryPoint: 'main',
                buffers: [
                    {
                        arrayStride: 12,
                        attributes: [{ shaderLocation: 0, offset: 0, format: 'float32x3' }],
                    },
                ],
            },
            fragment: {
                module: device.createShaderModule({ code: FRAG_SHADER }),
                entryPoint: 'main',
                targets: [{ format: 'rgba8unorm' }],
            },
            depthStencil: {
                format: 'depth24plus',
                depthWriteEnabled: true,
                depthCompare: 'less',
            },
            primitive: { topology: 'triangle-list', cullMode: 'none' },
        });

        return { renderPipeline, camBGL, idBGL };
    }

    /**
     * Returns the cached render pipeline for a device, building it on demand.
     */
    private getRenderPipeline(device: GPUDevice): CachedRenderPipeline {
        const cached = this.renderPipelineCache.get(device);
        if (cached) {
            return cached;
        }

        const pipeline = this.buildRenderPipeline(device);
        this.renderPipelineCache.set(device, pipeline);
        return pipeline;
    }

    /**
     * Builds the compute pipeline that reduces tiled render output.
     */
    private buildCountPipeline(device: GPUDevice): {
        countPipeline: GPUComputePipeline;
        countBGL: GPUBindGroupLayout;
    } {
        const countBGL = device.createBindGroupLayout({
            entries: [
                {
                    binding: 0,
                    visibility: GPUShaderStage.COMPUTE,
                    texture: { sampleType: 'float', viewDimension: '2d' },
                },
                { binding: 1, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'storage' } },
                { binding: 2, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'storage' } },
                { binding: 3, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'read-only-storage' } },
                { binding: 4, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'uniform', minBindingSize: 32 } },
            ],
        });

        const countPipeline = device.createComputePipeline({
            layout: device.createPipelineLayout({ bindGroupLayouts: [countBGL] }),
            compute: {
                module: device.createShaderModule({ code: COUNT_SHADER }),
                entryPoint: 'main',
            },
        });

        return { countPipeline, countBGL };
    }

    /**
     * Returns the cached count pipeline for a device, building it on demand.
     */
    private getCountPipeline(device: GPUDevice): CachedCountPipeline {
        const cached = this.countPipelineCache.get(device);
        if (cached) {
            return cached;
        }

        const pipeline = this.buildCountPipeline(device);
        this.countPipelineCache.set(device, pipeline);
        return pipeline;
    }

    /**
     * Binds the tile texture and reduction buffers for the count pass.
     */
    private buildCountBindGroup(
        device: GPUDevice,
        countBGL: GPUBindGroupLayout,
        tileView: GPUTextureView,
        countBuffers: CountBuffers,
    ): GPUBindGroup {
        return device.createBindGroup({
            layout: countBGL,
            entries: [
                { binding: 0, resource: tileView },
                { binding: 1, resource: { buffer: countBuffers.totalsBuf } },
                { binding: 2, resource: { buffer: countBuffers.objectBuf } },
                { binding: 3, resource: { buffer: countBuffers.sampleSourcesBuf } },
                { binding: 4, resource: { buffer: countBuffers.paramsBuf } },
            ],
        });
    }

    /**
     * Encodes one pass per batch with a separate viewport and scissor rectangle for each sample.
     */
    private encodeRenderPass(
        encoder: GPUCommandEncoder,
        sampleCount: number,
        gridSize: number,
        tileSize: number,
        tileView: GPUTextureView,
        depthView: GPUTextureView,
        renderPipeline: GPURenderPipeline,
        camBG: GPUBindGroup,
        cameraStride: number,
        draws: GpuFeatureDraw[],
        idBGs: GPUBindGroup[],
    ): void {
        // Tiles do not overlap, so one pass serves every sample without reloading the attachments.
        const pass = encoder.beginRenderPass({
            colorAttachments: [
                {
                    view: tileView,
                    loadOp: 'clear',
                    storeOp: 'store',
                    clearValue: { r: 0, g: 0, b: 0, a: 0 },
                },
            ],
            depthStencilAttachment: {
                view: depthView,
                depthLoadOp: 'clear',
                depthStoreOp: 'discard',
                depthClearValue: 1,
            },
        });
        pass.setPipeline(renderPipeline);

        for (let i = 0; i < sampleCount; i++) {
            const col = i % gridSize;
            const row = Math.floor(i / gridSize);
            pass.setViewport(col * tileSize, row * tileSize, tileSize, tileSize, 0, 1);
            pass.setScissorRect(col * tileSize, row * tileSize, tileSize, tileSize);
            pass.setBindGroup(0, camBG, [i * cameraStride]);

            for (let j = 0; j < draws.length; j++) {
                const draw = draws[j];
                pass.setBindGroup(1, idBGs[j]);
                pass.setVertexBuffer(0, draw.vBuf);
                pass.setIndexBuffer(draw.iBuf, 'uint32');
                pass.drawIndexed(draw.indexCount, 1, draw.firstIndex ?? 0);
            }
        }

        pass.end();
    }

    /**
     * Encodes the compute pass that counts visible classes and objects.
     */
    private encodeCountPass(
        encoder: GPUCommandEncoder,
        countPipeline: GPUComputePipeline,
        countBG: GPUBindGroup,
        tileSize: number,
        sampleCount: number,
    ): void {
        const ts8 = tileSize / 8;
        const cPass = encoder.beginComputePass();
        cPass.setPipeline(countPipeline);
        cPass.setBindGroup(0, countBG);
        cPass.dispatchWorkgroups(ts8, ts8, sampleCount);
        cPass.end();
    }

    /**
     * Writes aggregated render metrics back onto the feature collection.
     *
     * Class metrics are normalized by rendered pixels and sample count, while
     * object metrics are written only for objects observed in at least one
     * sample.
     */
    private applyAggregation(
        collection: IdentifiedCollection<FeatureCollection>,
        sampleCounts: Uint32Array,
        metadata: RenderMetadata,
        totals: Uint32Array | Float64Array,
        tileSize: number,
        objectPixels?: Float64Array,
    ): IdentifiedCollection<FeatureCollection> {
        const totalPixels = tileSize * tileSize;
        return {
            ...collection,
            features: collection.features.map((feature, collectionIndex) => {
                const sampleCount = sampleCounts[collectionIndex];
                const render: Record<string, unknown> = {
                    sampleCount,
                };

                if (metadata.includeClasses) {
                    const classes: Record<string, number> = {};
                    for (let layerTypeIndex = 0; layerTypeIndex < metadata.layerTypes.length; layerTypeIndex++) {
                        const raw = totals[collectionIndex * metadata.layerTypes.length + layerTypeIndex] ?? 0;
                        classes[metadata.layerTypes[layerTypeIndex]] =
                            sampleCount > 0 ? raw / (totalPixels * sampleCount) : 0;
                    }
                    render.classes = classes;
                }

                if (metadata.includeObjects) {
                    const objects: Record<string, RenderObjectMetric> = {};
                    for (let objectIndex = 0; objectIndex < metadata.objectKeys.length; objectIndex++) {
                        const visibleSamples = totals[collectionIndex * metadata.objectKeys.length + objectIndex] ?? 0;

                        if (visibleSamples > 0) {
                            const metric: RenderObjectMetric = {
                                ...metadata.objects[objectIndex],
                                visible: true,
                                sampleRatio: sampleCount > 0 ? visibleSamples / sampleCount : 0,
                            };
                            if (objectPixels) {
                                const visiblePixels =
                                    objectPixels[collectionIndex * metadata.objectKeys.length + objectIndex];
                                const pixels = totalPixels * sampleCount;
                                metric.coverage = {
                                    visiblePixels,
                                    totalPixels: pixels,
                                    fraction: visiblePixels / pixels,
                                };
                            }
                            objects[metadata.objectKeys[objectIndex]] = metric;
                        }
                    }
                    render.objects = objects;
                }

                return {
                    ...feature,
                    properties: {
                        ...feature.properties,
                        compute: {
                            ...(feature.properties?.compute ?? {}),
                            render: {
                                ...((feature.properties?.compute as any)?.render ?? {}),
                                ...render,
                            },
                        },
                    },
                };
            }),
        };
    }
}
