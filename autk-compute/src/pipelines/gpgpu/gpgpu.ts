/**
 * @module AutkComputeGpgpu
 * GeoJSON-to-WGSL compute pipeline for feature-level GPU analysis.
 *
 * This module defines `ComputeGpgpu`, which packs feature data into GPU
 * buffers, generates a compute shader, and writes results back to
 * `feature.properties.compute`.
 */

import { Feature, FeatureCollection, Geometry, GeoJsonProperties } from 'geojson';

import type { FeatureDirectionalResult } from '../render/directional';
import { snapshotFeatures } from '../../feature-snapshot';
import { ensureAutkIds, isAutkId, type AutkId, type IdentifiedCollection, type IdentifiedFeature, valueAtPath, TypedArray } from '@urban-toolkit/autk-core';

import { GpuPipeline } from '../../workspace/runtime/gpu-pipeline';
import {
    attachFields,
    fieldHandles,
    prepareFields,
    uploadPacked,
    alignFields,
    fieldOrder,
    validateFields,
    writeNumeric,
    type FieldSchema,
    type FieldProgram,
    type GpuFieldProgram,
    type GpuFieldResult,
    type GpuFields,
} from '../../workspace/stdlib/data/feature-fields';
import { packGeometry } from '../../workspace/stdlib/data/geometry-encoding';

import { groupsFor, relatedRows, memberBindings } from './feature-sets';
import { GpuWorkspace, internal, type GpuMatrix } from '../../workspace/workspace';
import { bindOrder } from '../../workspace/stdlib/data/feature-order';
import type { AggregateParams, GpgpuPipelineParams } from '../types';

import type { GlobalVarMeta, ComputeConfig } from './types';

/** @inline */
type FeatureProgram = GpgpuPipelineParams<Geometry | null> | AggregateParams;
export interface GpuFeatureResult {
    output: GpuMatrix;
    /** Row identities at submission, including group membership for aggregates. */
    collection: IdentifiedCollection;
    columns: readonly string[];
}

type ComputeFeature = Feature<Geometry | null, GeoJsonProperties>;
type GlobalInputArrays = Record<string, Float32Array>;

const WGSL_IDENTIFIER_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/;
const WGSL_RESERVED_WORDS = new Set([
    'array',
    'atomic',
    'bitcast',
    'bool',
    'break',
    'case',
    'const',
    'continue',
    'continuing',
    'default',
    'discard',
    'else',
    'enable',
    'f16',
    'f32',
    'false',
    'fn',
    'for',
    'if',
    'i32',
    'let',
    'loop',
    'mat2x2',
    'mat2x3',
    'mat2x4',
    'mat3x2',
    'mat3x3',
    'mat3x4',
    'mat4x2',
    'mat4x3',
    'mat4x4',
    'override',
    'private',
    'ptr',
    'return',
    'sampler',
    'sampler_comparison',
    'storage',
    'struct',
    'switch',
    'texture_1d',
    'texture_2d',
    'texture_2d_array',
    'texture_3d',
    'texture_cube',
    'texture_cube_array',
    'texture_depth_2d',
    'texture_depth_2d_array',
    'texture_depth_cube',
    'texture_depth_cube_array',
    'texture_depth_multisampled_2d',
    'texture_external',
    'texture_multisampled_2d',
    'texture_storage_1d',
    'texture_storage_2d',
    'texture_storage_2d_array',
    'texture_storage_3d',
    'true',
    'type',
    'u32',
    'uniform',
    'var',
    'vec2',
    'vec2f',
    'vec2h',
    'vec2i',
    'vec2u',
    'vec3',
    'vec3f',
    'vec3h',
    'vec3i',
    'vec3u',
    'vec4',
    'vec4f',
    'vec4h',
    'vec4i',
    'vec4u',
    'while',
    '_',
]);
const INTERNAL_WGSL_SYMBOLS = new Set([
    'ArrayF32',
    'OutputArray',
    'AutkGeometryNode',
    'compute_value',
    'main',
    'idx',
    'id',
    'i',
]);

/**
 * GPGPU compute engine for feature-level GeoJSON analysis.
 *
 * `ComputeGpgpu` converts collection data into GPU inputs, builds a compute
 * shader around the user body, and writes the results into a copied feature
 * collection.
 */
export class ComputeGpgpu extends GpuPipeline {
    /** Merge consecutive direction batches by receiver ID, including runs that cross a batch boundary. */
    async reduceFeatureRuns(chunks: readonly FeatureDirectionalResult[], signal?: AbortSignal) {
        signal?.throwIfAborted();
        if (!chunks.length) throw new Error('Expected at least one directional result.');
        if (chunks.some(part => part.byId.size !== chunks[0].byId.size))
            throw new Error('Expected the same receiver IDs in every batch.');
        const result = new Map<AutkId, { count: number; longestRun: number }>();
        for (const id of chunks[0].byId.keys()) {
            if (!isAutkId(id)) throw new Error('Invalid receiver ID.');
            let count = 0, longestRun = 0, suffix = 0;
            for (const { byId, sampleCount } of chunks) {
                const part = byId.get(id);
                if (!part) throw new Error('Expected the same receiver IDs in every batch.');
                count += part.count;
                longestRun = Math.max(longestRun, part.longestRun, suffix + part.prefix);
                suffix = part.suffix === sampleCount ? suffix + sampleCount : part.suffix;
            }
            result.set(id, { count, longestRun });
        }
        return result as ReadonlyMap<AutkId, { count: number; longestRun: number }>;
    }

    /** Count positive samples and longest uninterrupted runs in a repeated
     * sequence of binary masks. A -1 index marks a break between intervals. */
    async reduceRuns(masks: readonly Uint8Array[], order: readonly number[], signal?: AbortSignal) {
        signal?.throwIfAborted();
        const n = masks[0]?.length;
        if (
            !n ||
            masks.some((m) => m.length !== n) ||
            !order.length ||
            order.some((i) => !Number.isInteger(i) || i < -1 || i >= masks.length)
        )
            throw new Error('Invalid mask dimensions or sequence.');
        const cols = Math.ceil(masks.length / 32);
        const count = new Uint32Array(n),
            longestRun = new Uint32Array(n);
        // Bound temporary storage even for long timelines and dense scenes.
        const chunk = Math.max(1, Math.floor((8 * 1024 * 1024) / Math.max(4, cols)));
        return GpuWorkspace.run(async (gpu) => {
            const sequence = await gpu.upload(Uint32Array.from(order));
            for (let start = 0; start < n; start += chunk) {
                const rows = Math.min(chunk, n - start);
                const packed = new Uint32Array(rows * cols);
                masks.forEach((mask, j) => {
                    const bit = 1 << (j & 31),
                        word = j >>> 5;
                    for (let r = 0; r < rows; r++) if (mask[start + r]) packed[r * cols + word] |= bit;
                });
                const bits = await gpu.upload(packed, cols);
                const runs = await gpu.orderedRuns(bits, sequence);
                const values = await gpu.read(runs);
                for (let r = 0; r < rows; r++) {
                    count[start + r] = values[r * 4];
                    longestRun[start + r] = values[r * 4 + 2];
                }
                gpu.release(bits);
                gpu.release(runs);
            }
            return { count, longestRun };
        }, signal);
    }

    /**
     * Executes a WGSL compute shader over a feature collection.
     *
     * @param params Compute parameters.
     * @returns Promise resolving to a copied collection with results in `feature.properties.compute`.
     * @throws If neither `resultField` nor `outputColumns` is provided.
     * @throws If WGSL identifiers are invalid or collide with reserved words.
     * @throws If the GPU rejects the pass with a validation, out-of-memory or internal error; the message includes the GPU's message.
     * @example
     * const gpgpu = new ComputeGpgpu();
     * const result = await gpgpu.run({
     *   collection: fc,
     *   variableMapping: { area: 'properties.area' },
     *   wgslBody: 'return area * 2.0;',
     *   resultField: 'doubledArea',
     * });
     */
    run<const S extends FieldSchema, G extends Geometry | null>(
        params: FieldProgram<S, G>,
    ): Promise<IdentifiedCollection<FeatureCollection<G>>>;
    run<G extends Geometry | null>(params: AggregateParams<G>): Promise<IdentifiedCollection<FeatureCollection<null>>>;
    run<G extends Geometry | null>(params: GpgpuPipelineParams<G>): Promise<IdentifiedCollection<FeatureCollection<G>>>;
    async run<G extends Geometry | null>(
        params: GpgpuPipelineParams<G> | AggregateParams<G> | FieldProgram<FieldSchema, G>,
    ): Promise<IdentifiedCollection> {
        if ('execute' in params) {
            const collection = snapshotFeatures(params.collection);
            const packed = prepareFields(collection, params.inputs, params.attributes);
            const { execute, inputs } = params;
            return GpuWorkspace.run(async (gpu) => {
                const fields = await uploadPacked(gpu, packed);
                const { outputs } = await this.runGpu(gpu, { fields, inputs, execute });
                return attachFields(collection, await gpu.readFields(outputs));
            });
        }
        return this.execute(params);
    }

    /** Run a feature program into workspace storage, optionally borrowing existing GPU fields. */
    runGpu<const S extends FieldSchema>(gpu: GpuWorkspace, params: GpuFieldProgram<S>): Promise<{ outputs: GpuFields }>;
    runGpu<const S extends FieldSchema, G extends Geometry | null>(
        gpu: GpuWorkspace,
        params: FieldProgram<S, G>,
    ): Promise<GpuFieldResult<G>>;
    runGpu(gpu: GpuWorkspace, params: FeatureProgram): Promise<GpuFeatureResult>;
    async runGpu(gpu: GpuWorkspace, params: FeatureProgram | FieldProgram | GpuFieldProgram) {
        const existing = 'fields' in params ? params.fields : undefined;
        const borrowed = existing ? fieldHandles(existing) : [];
        return gpu[internal]().scope(borrowed, async (child, keep) => {
            if ('execute' in params) {
                const collection = params.collection && snapshotFeatures(params.collection);
                const inputs = existing
                    ? await alignFields(child, existing)
                    : await uploadPacked(child, prepareFields(collection!, params.inputs, params.attributes));
                const rows = validateFields(inputs, params.inputs, collection?.features.length);
                const ids = fieldOrder(inputs);
                const result = await params.execute({ gpu: child, inputs, rows });
                validateFields(result.outputs, undefined, rows);
                const outputs = ids ? await alignFields(child, result.outputs, ids) : result.outputs;
                fieldHandles(outputs).forEach(keep);
                return collection ? { collection, outputs } : { outputs };
            }
            const result = await this.execute(params, child);
            keep(result.output);
            return result;
        });
    }

    private execute(params: FeatureProgram): Promise<IdentifiedCollection>;
    private execute(params: FeatureProgram, gpu: GpuWorkspace): Promise<GpuFeatureResult>;
    private async execute(
        params: FeatureProgram,
        gpu?: GpuWorkspace,
    ): Promise<GpuFeatureResult | IdentifiedCollection> {
        const scope = params.scope;
        if (scope && !['feature', 'group', 'collection', 'feature-set'].includes(scope.type))
            throw new Error('Unsupported execution scope.');
        const grouped = scope?.type === 'collection' || scope?.type === 'group';
        const aggregate = grouped ? groupsFor(params.collection, scope) : undefined;
        const reduction = 'reduction' in params ? params.reduction : undefined;
        if (reduction && !grouped) throw new Error('A reduction requires group or collection scope.');
        const secondary = scope?.type === 'feature-set' ? scope.set : undefined;
        if (scope?.type === 'feature-set' && !secondary) throw new Error('Missing feature set.');
        this.validateShaderConfiguration(params);
        if (secondary) this.validateShaderConfiguration({ ...secondary, wgslBody: params.wgslBody });
        const source = aggregate?.source ?? ensureAutkIds(params.collection);
        const members = secondary
            ? memberBindings(secondary, relatedRows(source, secondary), 'setSize')
            : aggregate && !reduction
              ? memberBindings(params, aggregate, 'groupSize')
              : undefined;
        const primary = grouped && !reduction ? { ...params, variableMapping: {} } : params;

        const { variableMapping, attributeArrays = {}, attributeMatrices = {}, wgslBody } = primary;

        const outputColumns =
            params.outputColumns?.slice() ?? (params.resultField ? [params.resultField] : gpu ? ['value'] : []);
        if (outputColumns.length === 0) {
            throw new Error('resultField or outputColumns must be provided');
        }

        const output = aggregate?.output ?? structuredClone(source);
        const features = (reduction ? source : output).features;
        const featureCount = features.length;
        if (members) this.validateShaderConfiguration(primary, members.symbols);
        if (featureCount === 0) {
            if (gpu) throw new Error('A GPU matrix requires at least one output row.');
            return output;
        }

        const mappings = Object.entries(variableMapping);
        const geometryVars = mappings.filter(([, path]) => path === 'geometry').map(([name]) => name);
        const numericMapping = Object.fromEntries(mappings.filter(([, path]) => path !== 'geometry'));
        const { orderedVarNames, inputArrays, scalarVars, arrayVars, matrixVars } = this.extractInputData(
            features,
            numericMapping,
            attributeArrays,
            attributeMatrices,
            featureCount,
        );
        const { globalVarNames, globalInputArrays, globalMeta } = this.extractGlobalData(params);

        const shader = this.buildShader(
            scalarVars,
            arrayVars,
            matrixVars,
            geometryVars,
            globalMeta,
            wgslBody,
            outputColumns.length,
            members,
        );
        const allInputArrays: Record<string, Float32Array | Uint32Array> = { ...inputArrays, ...globalInputArrays };
        if (geometryVars.length) {
            const { topology, points } = packGeometry(features);
            for (const name of geometryVars) {
                orderedVarNames.push(`${name}_topology`, `${name}_points`);
                allInputArrays[`${name}_topology`] = topology;
                allInputArrays[`${name}_points`] = points;
            }
        }
        const storageGlobals = new Set(globalMeta.filter((meta) => meta.kind !== 'scalar').map((meta) => meta.name));

        if (members) {
            Object.assign(allInputArrays, members.buffers);
            for (const key of Object.keys(members.buffers)) {
                storageGlobals.add(key);
                globalVarNames.push(key);
            }
        }
        const config = this.configuration(
            orderedVarNames,
            globalVarNames,
            storageGlobals,
            allInputArrays,
            shader,
            featureCount,
            outputColumns.length,
        );
        const matrix = async (workspace: GpuWorkspace) => {
            const mapped = await workspace.zeros(featureCount, outputColumns.length);
            await this.runCompute(config, { workspace, mapped });
            if (!aggregate || !reduction) return mapped;
            return workspace.reduce(mapped, reduction, {
                offsets: await workspace.upload(aggregate.offsets),
                members: await workspace.upload(aggregate.members),
            });
        };
        const rows = aggregate?.output.features ?? features;
        if (gpu)
            return { collection: { ...output, features: rows }, columns: outputColumns, output: bindOrder(await matrix(gpu), rows.map(f => f.autkId)) };
        const data = reduction
            ? await GpuWorkspace.run(async (workspace) => workspace.read(await matrix(workspace)))
            : (await this.runCompute(config)).out0;
        return this.applyResultsToFeatures(output, rows, data, outputColumns);
    }

    /**
     * Runs a prepared compute configuration and reads back typed output buffers.
     *
     * @param config Compute configuration.
     * @returns Output names mapped to readback typed arrays.
     * @throws If device creation fails or the storage binding limit is exceeded.
     * @throws If the GPU reports a validation (including shader compilation), out-of-memory or internal error for the pass; the message includes the GPU's message.
     * @example
     * const result = await pipeline.runCompute({
     *   shader: wgslCode,
     *   dispatchSize: [64, 1, 1],
     *   inputs: { data: { type: 'storage', data: new Float32Array(100), binding: 0 } },
     *   outputs: { out0: { size: 400, binding: 1, arrayType: Float32Array } },
     * });
     * @protected
     */
    protected async runCompute(
        config: ComputeConfig,
        destination?: { workspace: GpuWorkspace; mapped: GpuMatrix },
    ): Promise<{ [outputName: string]: TypedArray }> {
        const device = await this.getDevice();
        const { shader, entryPoint = 'main', dispatchSize, inputs, outputs } = config;
        const storageCount =
            Object.values(inputs).filter((input) => input.type === 'storage').length + Object.keys(outputs).length;
        if (storageCount > device.limits.maxStorageBuffersPerShaderStage) {
            throw new Error(
                `ComputeGpgpu: dispatch requires ${storageCount} storage buffers; device limit is ${device.limits.maxStorageBuffersPerShaderStage}.`,
            );
        }

        const inputBuffers = new Map<string, GPUBuffer>();
        const outputBuffers = new Map<string, GPUBuffer>();
        const stagingBuffers = new Map<string, GPUBuffer>();
        try {
            // A pass the GPU rejects would read back as zeros: reject with the GPU's message instead.
            await this.submitInErrorScopes(device, 'ComputeGpgpu', () => {
                const shaderModule = device.createShaderModule({ code: shader });
                const pipeline = device.createComputePipeline({
                    layout: 'auto',
                    compute: { module: shaderModule, entryPoint },
                });

                const outputSizes = new Map<string, number>();
                const groupEntries = new Map<number, GPUBindGroupEntry[]>();

                for (const [name, input] of Object.entries(inputs)) {
                    const group = input.group ?? 0;
                    const usage =
                        input.type === 'uniform'
                            ? GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST
                            : GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST;
                    const aligned = this.alignTo(input.data.byteLength, input.type === 'uniform' ? 16 : 4);
                    const buf = this.createBuffer(device, aligned, usage, input.data);
                    inputBuffers.set(name, buf);
                    const entries = groupEntries.get(group) ?? [];
                    entries.push({ binding: input.binding, resource: { buffer: buf } });
                    groupEntries.set(group, entries);
                }

                for (const [name, output] of Object.entries(outputs)) {
                    const group = output.group ?? 0;
                    const aligned = this.alignTo(output.size, 4);
                    const buf = destination
                        ? destination.workspace[internal]().storage(destination.mapped, device)
                        : this.createBuffer(device, aligned, GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC);
                    if (!destination) outputBuffers.set(name, buf);
                    outputSizes.set(name, aligned);
                    const entries = groupEntries.get(group) ?? [];
                    entries.push({ binding: output.binding, resource: { buffer: buf } });
                    groupEntries.set(group, entries);
                }

                const groups = [...groupEntries.keys()].sort((a, b) => a - b);
                const bindGroups = new Map<number, GPUBindGroup>();
                for (const g of groups) {
                    bindGroups.set(
                        g,
                        device.createBindGroup({
                            layout: pipeline.getBindGroupLayout(g),
                            entries: groupEntries.get(g)!,
                        }),
                    );
                }

                const encoder = device.createCommandEncoder();

                const pass = encoder.beginComputePass();
                pass.setPipeline(pipeline);
                for (const g of groups) {
                    pass.setBindGroup(g, bindGroups.get(g)!);
                }
                pass.dispatchWorkgroups(dispatchSize[0] ?? 1, dispatchSize[1] ?? 1, dispatchSize[2] ?? 1);
                pass.end();

                for (const [key, buf] of outputBuffers) {
                    const size = outputSizes.get(key)!;
                    const staging = this.createStagingBuffer(device, size);
                    stagingBuffers.set(key, staging);
                    encoder.copyBufferToBuffer(buf, 0, staging, 0, size);
                }

                device.queue.submit([encoder.finish()]);
            });

            const result: Record<string, TypedArray> = {};
            for (const [key, staging] of stagingBuffers) {
                const cfg = outputs[key];
                const Ctor = cfg.arrayType ?? Uint8Array;
                result[key] = await this.mapReadBuffer(staging, Ctor as new (ab: ArrayBuffer) => TypedArray);
            }

            return result;
        } finally {
            for (const buf of stagingBuffers.values()) {
                buf.destroy();
            }
            for (const buf of inputBuffers.values()) {
                buf.destroy();
            }
            for (const buf of outputBuffers.values()) {
                buf.destroy();
            }
        }
    }

    // ── Private helpers ───────────────────────────────────────────────────────

    /**
     * Builds a compute dispatch from packed inputs and generated shader code.
     *
     * @param featureVarNames Ordered feature-variable names.
     * @param globalVarNames Ordered global-variable names.
     * @param storageGlobals Global arrays and matrices bound as read-only storage.
     * @param inputArrays Packed input buffers keyed by variable name.
     * @param shader Complete WGSL shader source code.
     * @param featureCount Number of features to dispatch.
     * @param numOutputs Number of output columns.
     * @returns Bindings for one row-major output matrix.
     */
    private configuration(
        featureVarNames: string[],
        globalVarNames: string[],
        storageGlobals: Set<string>,
        inputArrays: Record<string, Float32Array | Uint32Array>,
        shader: string,
        featureCount: number,
        numOutputs: number,
    ) {
        const inputs: ComputeConfig['inputs'] = {};
        let binding = 0;

        featureVarNames.forEach((varName) => {
            inputs[varName] = { type: 'storage', data: inputArrays[varName], binding: binding++ };
        });
        globalVarNames.forEach((varName) => {
            inputs[varName] = {
                type: storageGlobals.has(varName) ? 'storage' : 'uniform',
                data: inputArrays[varName],
                binding: binding++,
            };
        });

        const outputs: ComputeConfig['outputs'] = {
            out0: { size: featureCount * numOutputs * 4, binding, arrayType: Float32Array },
        };
        return {
            shader,
            dispatchSize: [Math.min(65535, Math.ceil(featureCount / 64)), 1, 1],
            inputs,
            outputs,
        } satisfies ComputeConfig;
    }

    /**
     * Validates user-facing WGSL names and array/matrix dimensions before shader generation.
     *
     * @param params Pipeline parameters to validate.
     */
    private validateShaderConfiguration(
        params: GpgpuPipelineParams<Geometry | null> | AggregateParams,
        extra: string[] = [],
    ): void {
        const {
            variableMapping,
            attributeArrays = {},
            attributeMatrices = {},
            uniforms = {},
            uniformArrays = {},
            uniformMatrices = {},
        } = params;

        for (const [name, length] of Object.entries(attributeArrays)) {
            if (!Number.isSafeInteger(length) || length < 0) {
                throw new Error(`ComputeGpgpu: attributeArrays.${name} must be a nonnegative integer.`);
            }
        }
        for (const [name, { rows, cols }] of Object.entries(attributeMatrices)) {
            if (
                !Number.isSafeInteger(cols) ||
                cols <= 0 ||
                (rows !== 'auto' && (!Number.isSafeInteger(rows) || rows <= 0))
            ) {
                throw new Error(
                    `ComputeGpgpu: attributeMatrices.${name} requires positive integer dimensions or rows: 'auto'.`,
                );
            }
        }
        for (const [name, { cols }] of Object.entries(uniformMatrices)) {
            if (!Number.isSafeInteger(cols) || cols <= 0) {
                throw new Error(`ComputeGpgpu: uniformMatrices.${name}.cols must be a positive integer.`);
            }
        }

        const featureNames = Object.keys(variableMapping);
        const globalNames = [...Object.keys(uniforms), ...Object.keys(uniformArrays), ...Object.keys(uniformMatrices)];

        for (const name of featureNames) {
            this.validateWgslIdentifier(name, 'variableMapping');
        }
        for (const name of globalNames) {
            const context = name in uniforms ? 'uniforms' : name in uniformArrays ? 'uniformArrays' : 'uniformMatrices';
            this.validateWgslIdentifier(name, context);
        }

        const claimedSymbols = new Map<string, string>();
        for (const symbol of INTERNAL_WGSL_SYMBOLS) {
            claimedSymbols.set(symbol, 'internal WGSL symbol');
        }

        this.claimGeneratedSymbols(claimedSymbols, extra, 'feature set');
        for (const name of featureNames) {
            const path = variableMapping[name];
            if (path === 'geometry.coordinates') {
                throw new Error(
                    `ComputeGpgpu: map "${name}" to "geometry" to access GeoJSON coordinates and topology.`,
                );
            }
            if (path === 'geometry') {
                if (name in attributeMatrices || name in attributeArrays) {
                    throw new Error(
                        `ComputeGpgpu: geometry "${name}" is inferred and cannot be configured as an array or matrix.`,
                    );
                }
                this.claimGeneratedSymbols(
                    claimedSymbols,
                    [name, `${name}_points`, `${name}_topology`, `${name}_node`],
                    `geometry "${name}"`,
                );
                continue;
            }
            const kind = name in attributeMatrices ? 'matrix' : name in attributeArrays ? 'array' : 'scalar';
            this.claimGeneratedSymbols(
                claimedSymbols,
                this.getFeatureGeneratedSymbols(name, kind),
                `feature "${name}"`,
            );
        }

        for (const name of Object.keys(uniforms)) {
            this.claimGeneratedSymbols(
                claimedSymbols,
                this.getGlobalGeneratedSymbols(name, 'scalar'),
                `uniform "${name}"`,
            );
        }
        for (const name of Object.keys(uniformArrays)) {
            this.claimGeneratedSymbols(
                claimedSymbols,
                this.getGlobalGeneratedSymbols(name, 'array'),
                `uniform array "${name}"`,
            );
        }
        for (const name of Object.keys(uniformMatrices)) {
            this.claimGeneratedSymbols(
                claimedSymbols,
                this.getGlobalGeneratedSymbols(name, 'matrix'),
                `uniform matrix "${name}"`,
            );
        }
    }

    /**
     * Validates that a string is a legal WGSL identifier.
     *
     * @param name Candidate WGSL identifier.
     * @param context Identifier source used in error messages.
     */
    private validateWgslIdentifier(name: string, context: string): void {
        if (!WGSL_IDENTIFIER_PATTERN.test(name)) {
            throw new Error(`ComputeGpgpu: invalid WGSL identifier "${name}" in ${context}.`);
        }
        if (WGSL_RESERVED_WORDS.has(name)) {
            throw new Error(`ComputeGpgpu: WGSL identifier "${name}" is reserved and cannot be used in ${context}.`);
        }
    }

    /**
     * Reserves generated WGSL symbols and rejects collisions.
     *
     * @param claimedSymbols Shared registry of already claimed symbols.
     * @param symbols Newly generated symbols to reserve.
     * @param owner Owner label used in collision errors.
     */
    private claimGeneratedSymbols(claimedSymbols: Map<string, string>, symbols: string[], owner: string): void {
        for (const symbol of symbols) {
            const existingOwner = claimedSymbols.get(symbol);
            if (existingOwner) {
                throw new Error(
                    `ComputeGpgpu: generated WGSL symbol collision for "${symbol}" between ${existingOwner} and ${owner}.`,
                );
            }
            claimedSymbols.set(symbol, owner);
        }
    }

    /**
     * Returns the WGSL helper symbols generated for a feature variable.
     *
     * @param name Variable name.
     * @param kind Variable shape used by the shader builder.
     * @returns Generated symbol names for the feature variable.
     */
    private getFeatureGeneratedSymbols(name: string, kind: 'scalar' | 'array' | 'matrix'): string[] {
        const symbols = [name, `${name}Buf`];
        if (kind !== 'scalar') {
            symbols.push(`${name}_offset`);
        }
        if (kind === 'array') {
            symbols.push(`${name}_Array`, `${name}_length`);
        } else if (kind === 'matrix') {
            const rowsVarName = `${name}__varrows`;
            symbols.push(`${name}_Matrix`, `${name}_rows`, `${name}_cols`, rowsVarName, `${rowsVarName}Buf`);
        }
        return symbols;
    }

    /**
     * Returns the WGSL helper symbols generated for a global variable.
     *
     * @param name Variable name.
     * @param kind Variable shape used by the shader builder.
     * @returns Generated symbol names for the global variable.
     */
    private getGlobalGeneratedSymbols(name: string, kind: 'scalar' | 'array' | 'matrix'): string[] {
        const symbols = kind === 'scalar' ? [name, `${name}Buf`, `${name}_Uniform`] : [name];
        if (kind === 'array') {
            symbols.push(`${name}_Array`, `${name}_length`);
        } else if (kind === 'matrix') {
            symbols.push(`${name}_Matrix`, `${name}_rows`, `${name}_cols`);
        }
        return symbols;
    }

    /**
     * Extracts and flattens per-feature input data into columnar typed arrays.
     *
     * @param features Source features to read from.
     * @param variableMapping Maps WGSL variable names to property paths.
     * @param arrayVariables Per-feature array lengths keyed by variable name.
     * @param matrixVariables Per-feature matrix definitions keyed by variable name.
     * @param featureCount Total number of features in the dispatch.
     * @returns Packed input arrays, ordered variable names, and shader metadata.
     */
    private extractInputData(
        features: ComputeFeature[],
        variableMapping: Record<string, string>,
        arrayVariables: Record<string, number>,
        matrixVariables: Record<string, { rows: number | 'auto'; cols: number }>,
        featureCount: number,
    ) {
        const orderedVarNames = Object.keys(variableMapping);
        const inputArrays: { [varName: string]: Float32Array } = {};
        const scalarVars: string[] = [];
        const arrayVars: Array<{ name: string; length: number }> = [];
        const matrixVars: Array<{
            name: string;
            rows: number;
            cols: number;
            variableRows?: boolean;
            rowsVarName?: string;
        }> = [];

        const accessors = orderedVarNames.map((varName) => {
            const path = this.normalizePropertyPath(variableMapping[varName]);
            const isArray = varName in arrayVariables;
            const isMatrix = varName in matrixVariables;
            let kind: 'scalar' | 'array' | 'matrix_fixed' | 'matrix_auto' = 'scalar';
            let cols = 0;
            let rows = 0;
            let length = 0;

            if (isMatrix) {
                const m = matrixVariables[varName];
                cols = m.cols;
                if (m.rows === 'auto') {
                    kind = 'matrix_auto';
                } else {
                    kind = 'matrix_fixed';
                    rows = m.rows as number;
                }
            } else if (isArray) {
                kind = 'array';
                length = arrayVariables[varName];
            }

            return {
                varName,
                path,
                kind,
                cols,
                rows,
                length,
                maxRows: 0,
                actualRows: new Float32Array(featureCount),
            };
        });

        // Pass 1: resolve max row count for auto-sized matrices.
        for (let i = 0; i < featureCount; i++) {
            const feat = features[i];
            for (const acc of accessors) {
                if (acc.kind === 'matrix_auto') {
                    const val = valueAtPath(feat, acc.path);
                    const len = Array.isArray(val) ? val.length : 0;
                    acc.actualRows[i] = len;
                    if (len > acc.maxRows) {
                        acc.maxRows = len;
                    }
                }
            }
        }

        // Pass 2: allocate contiguous typed array buffers.
        for (const acc of accessors) {
            if (acc.kind === 'scalar') {
                inputArrays[acc.varName] = new Float32Array(featureCount);
                scalarVars.push(acc.varName);
            } else if (acc.kind === 'array') {
                inputArrays[acc.varName] = new Float32Array(featureCount * Math.max(1, acc.length));
                arrayVars.push({ name: acc.varName, length: acc.length });
            } else if (acc.kind === 'matrix_fixed') {
                inputArrays[acc.varName] = new Float32Array(featureCount * acc.rows * acc.cols);
                matrixVars.push({ name: acc.varName, rows: acc.rows, cols: acc.cols });
            } else if (acc.kind === 'matrix_auto') {
                inputArrays[acc.varName] = new Float32Array(featureCount * Math.max(1, acc.maxRows * acc.cols));
                const rowsVarName = `${acc.varName}__varrows`;
                inputArrays[rowsVarName] = acc.actualRows;
                matrixVars.push({
                    name: acc.varName,
                    rows: acc.maxRows,
                    cols: acc.cols,
                    variableRows: true,
                    rowsVarName,
                });
            }
        }

        // Pass 3: populate buffers in a single feature iteration.
        for (let i = 0; i < featureCount; i++) {
            const feat = features[i];
            for (const acc of accessors) {
                const val = valueAtPath(feat, acc.path);
                const arr = inputArrays[acc.varName];

                if (acc.kind === 'scalar') writeNumeric(arr, i, val, []);
                else if (acc.kind === 'array') writeNumeric(arr, i * acc.length, val, [acc.length]);
                else {
                    const rows = acc.kind === 'matrix_fixed' ? acc.rows : acc.maxRows;
                    writeNumeric(arr, i * rows * acc.cols, val, [rows, acc.cols]);
                }
            }
        }

        const reorderedVarNames: string[] = [...scalarVars];
        for (const av of arrayVars) {
            reorderedVarNames.push(av.name);
        }
        for (const mv of matrixVars) {
            reorderedVarNames.push(mv.name);
            if (mv.variableRows && mv.rowsVarName) {
                reorderedVarNames.push(mv.rowsVarName);
            }
        }

        return { orderedVarNames: reorderedVarNames, inputArrays, scalarVars, arrayVars, matrixVars };
    }

    /**
     * Extracts global constant data (scalars, arrays, matrices) from pipeline parameters.
     *
     * @param params Pipeline parameters containing uniform definitions.
     * @returns Ordered global variable names, packed input arrays, and shader metadata.
     */
    private extractGlobalData(params: GpgpuPipelineParams<Geometry | null> | AggregateParams) {
        const { uniforms = {}, uniformArrays = {}, uniformMatrices = {} } = params;
        const globalVarNames: string[] = [];
        const globalInputArrays: GlobalInputArrays = {};
        const globalMeta: GlobalVarMeta[] = [];

        for (const [name, value] of Object.entries(uniforms)) {
            globalInputArrays[name] = this.packUniformFloats([Number.isFinite(value) ? value : 0]);
            globalMeta.push({ kind: 'scalar', name });
            globalVarNames.push(name);
        }

        for (const [name, data] of Object.entries(uniformArrays)) {
            globalInputArrays[name] = this.packUniformFloats(
                data.map((v) => (Number.isFinite(Number(v)) ? Number(v) : 0)),
            );
            globalMeta.push({ kind: 'array', name, length: data.length });
            globalVarNames.push(name);
        }

        for (const [name, { data, cols }] of Object.entries(uniformMatrices)) {
            const rows = data.length;
            const flattened = new Float32Array(rows * cols);
            for (let r = 0; r < rows; r++) {
                for (let c = 0; c < cols; c++) {
                    const v = Number(data[r]?.[c] ?? 0);
                    flattened[r * cols + c] = Number.isFinite(v) ? v : 0;
                }
            }
            globalInputArrays[name] = this.packUniformFloats(flattened);
            globalMeta.push({ kind: 'matrix', name, rows, cols });
            globalVarNames.push(name);
        }

        return { globalVarNames, globalInputArrays, globalMeta };
    }

    /**
     * Writes computed results back to feature properties under `.compute`.
     *
     * @param geojson Original FeatureCollection used as the base for the return value.
     * @param features Features that were dispatched to the GPU.
     * @param result Computed output arrays read back from the GPU.
     * @param outputColumns Output field names in matrix column order.
     * @returns New FeatureCollection with results written to `feature.properties.compute`.
     */
    private applyResultsToFeatures<G extends Geometry | null>(
        geojson: FeatureCollection<G>,
        features: IdentifiedFeature<FeatureCollection<G>>[],
        result: TypedArray,
        outputColumns: string[],
    ): IdentifiedCollection<FeatureCollection<G>> {
        const newFeatures = features.map((feature, i) => {
            const properties = feature.properties ? { ...feature.properties } : {};
            const computeProps = properties.compute ? { ...properties.compute } : {};
            outputColumns.forEach((col, o) => {
                computeProps[col] = result[i * outputColumns.length + o];
            });
            properties.compute = computeProps;
            return { ...feature, properties };
        });
        return { ...geojson, features: newFeatures };
    }

    /**
     * Generates WGSL shader code from variable metadata and the user-provided function body.
     *
     * @param scalarVars Scalar variable names.
     * @param arrayVars Array variable metadata.
     * @param matrixVars Matrix variable metadata.
     * @param geometryVars Inferred GeoJSON geometry variable names.
     * @param globalMeta Global scalar and read-only storage metadata.
     * @param wgslBody User-provided WGSL function body.
     * @param numOutputs Number of output columns.
     * @returns Complete WGSL shader source code.
     */
    private buildShader(
        scalarVars: string[],
        arrayVars: Array<{ name: string; length: number }>,
        matrixVars: Array<{
            name: string;
            rows: number;
            cols: number;
            variableRows?: boolean;
            rowsVarName?: string;
        }>,
        geometryVars: string[],
        globalMeta: GlobalVarMeta[],
        wgslBody: string,
        numOutputs: number,
        members?: ReturnType<typeof memberBindings>,
    ): string {
        let bindingIdx = 0;
        const bufferDecls: string[] = [];
        const locals: string[] = [];
        const arrayCopyCode: string[] = [];
        const computeFunctionParams: string[] = [];
        const computeFunctionArgs: string[] = [];
        const arrayTypeDecls: string[] = [];

        const structDef = 'struct ArrayF32 { data: array<f32> }';

        for (const name of scalarVars) {
            bufferDecls.push(`@group(0) @binding(${bindingIdx++}) var<storage, read> ${name}Buf: ArrayF32;`);
            locals.push(`  let ${name}: f32 = ${name}Buf.data[idx];`);
            computeFunctionParams.push(`${name}: f32`);
            computeFunctionArgs.push(name);
        }

        for (const { name, length } of arrayVars) {
            bufferDecls.push(`@group(0) @binding(${bindingIdx++}) var<storage, read> ${name}Buf: ArrayF32;`);
            const storageLength = Math.max(1, length);
            arrayTypeDecls.push(`alias ${name}_Array = array<f32, ${storageLength}>;`);
            locals.push(`  let ${name}_offset: u32 = idx * ${storageLength}u;`);
            arrayCopyCode.push(`  var ${name}: ${name}_Array;`);
            arrayCopyCode.push(
                `  for (var i = 0u; i < ${storageLength}u; i++) { ${name}[i] = ${name}Buf.data[${name}_offset + i]; }`,
            );
            computeFunctionParams.push(`${name}: ${name}_Array`, `${name}_length: u32`);
            computeFunctionArgs.push(name, `${length}u`);
        }

        for (const { name, rows, cols, variableRows, rowsVarName } of matrixVars) {
            bufferDecls.push(`@group(0) @binding(${bindingIdx++}) var<storage, read> ${name}Buf: ArrayF32;`);
            if (variableRows && rowsVarName) {
                bufferDecls.push(`@group(0) @binding(${bindingIdx++}) var<storage, read> ${rowsVarName}Buf: ArrayF32;`);
                locals.push(`  let ${name}_rows: u32 = u32(${rowsVarName}Buf.data[idx]);`);
            }
            const matrixSize = Math.max(1, rows * cols);
            arrayTypeDecls.push(`alias ${name}_Matrix = array<f32, ${matrixSize}>;`);
            locals.push(`  let ${name}_offset: u32 = idx * ${matrixSize}u;`);
            arrayCopyCode.push(`  var ${name}: ${name}_Matrix;`);
            arrayCopyCode.push(
                `  for (var i = 0u; i < ${matrixSize}u; i++) { ${name}[i] = ${name}Buf.data[${name}_offset + i]; }`,
            );
            computeFunctionParams.push(`${name}: ${name}_Matrix`, `${name}_rows: u32`, `${name}_cols: u32`);
            computeFunctionArgs.push(name, variableRows ? `${name}_rows` : `${rows}u`, `${cols}u`);
        }

        if (geometryVars.length || members?.geometry) {
            bufferDecls.push(
                'struct AutkGeometryNode { index: u32, kind: u32, pointStart: u32, pointEnd: u32, next: u32 }',
            );
        }
        for (const name of geometryVars) {
            bufferDecls.push(
                `@group(0) @binding(${bindingIdx++}) var<storage, read> ${name}_topology: array<u32>;`,
                `@group(0) @binding(${bindingIdx++}) var<storage, read> ${name}_points: array<vec4f>;`,
                `fn ${name}_node(nodeIndex: u32) -> AutkGeometryNode {
                    let offset = 1u + ${name}_topology[0] + nodeIndex * 4u;
                    return AutkGeometryNode(nodeIndex, ${name}_topology[offset], ${name}_topology[offset + 1u],
                        ${name}_topology[offset + 2u], ${name}_topology[offset + 3u]);
                }`,
            );
            locals.push(`  _ = ${name}_points[0];`);
            computeFunctionParams.push(`${name}: AutkGeometryNode`);
            computeFunctionArgs.push(`${name}_node(${name}_topology[idx + 1u])`);
        }

        for (const meta of globalMeta) {
            if (meta.kind === 'scalar') {
                const uniformStruct = `${meta.name}_Uniform`;
                bufferDecls.push(`struct ${uniformStruct} { data: array<vec4f, 1>, }`);
                bufferDecls.push(`@group(0) @binding(${bindingIdx++}) var<uniform> ${meta.name}Buf: ${uniformStruct};`);
                locals.push(`  let ${meta.name}: f32 = ${meta.name}Buf.data[0].x;`);
                computeFunctionParams.push(`${meta.name}: f32`);
                computeFunctionArgs.push(meta.name);
                continue;
            }
            // Read global arrays in place: copying and passing large arrays by value
            // can exceed GPU compiler stack limits, even below the uniform size limit.
            const isArray = meta.kind === 'array';
            const size = isArray ? meta.length : meta.rows * meta.cols;
            const alias = isArray ? `${meta.name}_Array` : `${meta.name}_Matrix`;
            arrayTypeDecls.push(`alias ${alias} = array<f32, ${Math.max(1, size)}>;`);
            bufferDecls.push(`@group(0) @binding(${bindingIdx++}) var<storage, read> ${meta.name}: ${alias};`);
            // Keep configured bindings in the automatic layout even when the user body
            // does not access a global. Empty globals have a one-element physical buffer.
            locals.push(`  _ = ${meta.name}[0];`);
            if (isArray) {
                computeFunctionParams.push(`${meta.name}_length: u32`);
                computeFunctionArgs.push(`${meta.length}u`);
            } else {
                computeFunctionParams.push(`${meta.name}_rows: u32`, `${meta.name}_cols: u32`);
                computeFunctionArgs.push(`${meta.rows}u`, `${meta.cols}u`);
            }
        }

        if (members) {
            bufferDecls.push(members.declare(bindingIdx));
            bindingIdx += Object.keys(members.buffers).length;
            locals.push(members.initialize);
        }
        const multiOutput = numOutputs > 1;
        const returnType = multiOutput ? 'OutputArray' : 'f32';
        const outputTypeDecl = multiOutput ? `alias OutputArray = array<f32, ${numOutputs}>;` : '';
        const writes = Array.from(
            { length: numOutputs },
            (_, i) => `out0Buf.data[idx*${numOutputs}u+${i}u]=result${multiOutput ? '[' + i + ']' : ''};`,
        ).join('\n');
        return `${structDef}
                ${outputTypeDecl}
                ${arrayTypeDecls.join('\n')}
                ${bufferDecls.join('\n')}
                @group(0) @binding(${bindingIdx}) var<storage,read_write> out0Buf:ArrayF32;
                fn compute_value(${computeFunctionParams.join(', ')}) -> ${returnType} { ${wgslBody} }
                @compute @workgroup_size(64)
                fn main(@builtin(global_invocation_id) gid:vec3u,@builtin(num_workgroups) groups:vec3u) {
                    for(var idx=gid.x;idx<arrayLength(&out0Buf.data)/${numOutputs}u;idx+=groups.x*64u) {
                        ${locals.join('\n')}
                        ${arrayCopyCode.join('\n')}
                        let result=compute_value(${computeFunctionArgs.join(', ')});
                        ${writes}
                    }
                }`;
    }

    /**
     * Packs uniform values into a `vec4`-aligned float buffer.
     *
     * @param values Numeric values to pack.
     * @returns Padded `Float32Array` ready for uniform upload.
     */
    private packUniformFloats(values: ArrayLike<number>): Float32Array {
        const packed = new Float32Array(Math.max(4, Math.ceil(values.length / 4) * 4));
        for (let i = 0; i < values.length; i++) {
            packed[i] = Number(values[i]) || 0;
        }
        return packed;
    }

    /**
     * Normalizes a property path to ensure it has the correct prefix.
     *
     * @param path Property path to normalize.
     * @returns Normalized path with the expected prefix.
     */
    private normalizePropertyPath(path: string): string {
        return path.startsWith('properties.') || path.startsWith('geometry.') || path === 'id'
            ? path
            : `properties.${path}`;
    }
}
