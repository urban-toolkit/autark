import type { AutkId } from '@urban-toolkit/autk-core';
import { align, bindOrder, orderOf } from '../workspace/stdlib/data/feature-order';
import { parameterSnapshot, type ModelData, type ModelFormat, type AlgorithmParameters } from './serialization';

import {
    attachFields,
    defaultPath,
    fieldHandles,
    fieldOrder,
    packFields,
    uploadPacked,
    validateFields,
    validateNames,
    type GpuFields,
    type HostFields,
    type HostMatrix,
} from '../workspace/stdlib/data/feature-fields';
import {
    materialize,
    handles,
    deviceResult,
    deviceOutputs,
    splitModel,
    restoreBuffers,
    type GpuAlgorithmParams,
    type GpuAlgorithmResult,
    type GpuFittedModel,
    type MatrixFields,
} from './resident';
import type { Geometry } from 'geojson';
import { batchRows } from '../workspace/stdlib/statistics/batches';
import { numericSource, trainingOffsets, translateState } from './coordinates';
import { snapshotFeatures } from '../feature-snapshot';
import { GpuWorkspace, internal, type GpuMatrix } from '../workspace/workspace';
import { prepareWeights, uploadWeights, weightHandles, type GpuSpatialWeights } from '../workspace/stdlib/spatial/weights';
import {
    supportsFit,
    registeredAlgorithm,
    getEntry,
    inputNames,
    validateShape,
    optionsFor,
    isSchema,
    type Registered,
    type AlgorithmParams,
    type AlgorithmResult,
    type PipelineStep,
    type PipelineParams,
} from './registry';
import { ComputeModel } from './model';
import type { FormatFor } from './registry';

export async function runAlgorithm<G extends Geometry | null, A extends string>(
    params: AlgorithmParams<G> & { algorithm: A },
    fitOnly = false,
) {
    const { models, ...result } = await runStages(params, [params], undefined, fitOnly);
    return { ...result, model: models[0] as ComputeModel<FormatFor<A>> | undefined };
}

function resolvePaths(def: Registered, supplied: AlgorithmParams['attributes']) {
    const schema = isSchema(def.inputs) ? def.inputs : undefined;
    const attributes =
        supplied === undefined && schema ? Object.keys(schema).map((name) => defaultPath(schema, name)) : supplied;
    if (!attributes || typeof attributes !== 'object') throw new Error('Expected algorithm attributes.');
    const names = inputNames(def.inputs);
    if (
        !Array.isArray(attributes) &&
        names &&
        (Object.keys(attributes).length !== names.length ||
            names.some((name) => !Object.prototype.hasOwnProperty.call(attributes, name)))
    )
        throw new Error('Expected exactly the named inputs: ' + names.join(', '));
    const paths = Array.isArray(attributes)
        ? [...attributes]
        : (names ?? Object.keys(attributes)).map((n) => (attributes as Record<string, string>)[n]);
    validateNames(paths);
    return paths;
}

function resolveColumns(def: Registered, paths: string[], params: PipelineStep, parameters: AlgorithmParameters) {
    if (params.outputColumns !== undefined) validateNames(params.outputColumns);
    if (params.outputColumns && params.resultField !== undefined)
        throw new Error('Choose outputColumns or resultField.');
    const columns = params.outputColumns
        ? [...params.outputColumns]
        : params.resultField !== undefined
          ? [params.resultField]
          : (def.defaultColumns?.(paths, parameters) ?? (def.outputWidth === 0 ? [] : [params.algorithm]));
    validateShape(def, paths.length, columns.length, parameters);
    if (def.outputWidth !== 0) validateNames(columns);
    return columns;
}

export function nextAttributes(def: Registered, previous: string[]) {
    return isSchema(def.inputs) ? Object.keys(def.inputs) : previous;
}

interface Stage {
    offsets?: number[];
    gpuFitted?: MatrixFields;
    def: Registered;
    paths: string[];
    columns: string[];
    parameters: AlgorithmParameters;
}
type StageResult = AlgorithmResult & Pick<GpuAlgorithmResult, 'summary'>;

export function preparePlan(
    steps: readonly PipelineStep[],
    attributes: AlgorithmParams['attributes'],
    fitOnly: boolean,
) {
    const plan: Stage[] = [];
    for (const step of steps) {
        const def = registeredAlgorithm(step.algorithm);
        if (!def) throw new Error('Unknown algorithm: ' + step.algorithm);
        if (fitOnly && !supportsFit(def)) throw new Error('Algorithm did not produce a reusable model.');
        const paths = plan.length ? nextAttributes(def, plan[plan.length - 1].columns) : resolvePaths(def, attributes);
        const parameters = optionsFor(def, step.parameters === undefined ? {} : step.parameters);
        const columns = resolveColumns(def, paths, step, parameters);
        plan.push({ def, paths, columns, parameters });
    }
    return plan;
}

/** One execution path for single models, pipeline training and replay. */
export async function executeStages(
    gpu: GpuWorkspace,
    plan: Stage[],
    current: StageResult,
    options:
        | {
              fitted?: ModelData<ModelFormat>[];
              fitOnly?: boolean;
              target?: GpuMatrix;
              weights?: GpuSpatialWeights;
              borrowed?: never;
          }
        | { fitted: ModelData<ModelFormat>[]; borrowed: GpuMatrix[]; fitOnly?: never; target?: never; weights?: never },
) {
    const { fitted, fitOnly = false, target } = options;
    const signal = gpu[internal]().signal;
    const external = new Set(options.borrowed);
    const deviceOnly = options.borrowed !== undefined;
    const models: ComputeModel[] = [];
    for (const [index, stage] of plan.entries()) {
        const last = index === plan.length - 1;
        const { def, paths, columns, parameters } = stage;
        signal?.throwIfAborted();
        const entry = getEntry(def.name);
        if (entry?.public !== def) throw new Error('Algorithm registration changed.');
        const { output: input, outputs: inputs } = current;
        const source =
            isSchema(def.inputs) && inputs
                ? { inputs, rows: validateFields(inputs, def.inputs) }
                : !isSchema(def.inputs) && input && input.kind === 'f32' && input.cols === paths.length
                  ? { input }
                  : undefined;
        if (!source) throw new Error('Incompatible pipeline input for ' + def.name);
        const borrowed = input ? [input] : fieldHandles(inputs!);
        if (last && target) borrowed.push(target);
        if (last) borrowed.push(...weightHandles(options.weights));
        current = await gpu[internal]().scope(
            [...borrowed, ...Object.values(stage.gpuFitted ?? {})],
            async (child, keep) => {
                const ctx = {
                    ...source,
                    gpu: child,
                    attributes: Object.freeze(paths),
                    parameters,
                    signal,
                    target: last ? target : undefined,
                    weights: last ? options.weights : undefined,
                    fitted: fitted?.[index],
                    gpuFitted:
                        def.modelFormat === 'structured' && fitted
                            ? await restoreBuffers(child, fitted[index])
                            : stage.gpuFitted,
                    requested: { output: !last || !fitOnly, model: !fitted, metrics: last && !fitOnly && !fitted },
                };
                const raw = await entry.execute(ctx);
                const result: StageResult = deviceOnly
                    ? deviceOutputs(raw)
                    : await materialize(ctx, raw, def.modelFormat);
                if (registeredAlgorithm(def.name) !== def) throw new Error('Algorithm registration changed.');
                if (result.output && result.output.cols !== columns.length)
                    throw new Error('Algorithm output shape does not match result columns.');
                if (fitOnly && !result.model)
                    throw new Error('Algorithm did not produce a reusable model: ' + def.name);
                if (result.model) models.push(portable(stage, result.model));
                if (last && fitOnly) return {};
                if (last) {
                    handles({ ...result, model: undefined }).forEach(keep);
                    return result;
                }
                if (isSchema(plan[index + 1].def.inputs)) {
                    if (!result.outputs) throw new Error('Expected structured pipeline outputs from ' + def.name);
                    fieldHandles(result.outputs).forEach(keep);
                    return { outputs: result.outputs };
                }
                if (!result.output) throw new Error('Expected a pipeline output matrix from ' + def.name);
                keep(result.output);
                return { output: result.output };
            },
        );
        const retained = new Set(handles({ ...current, model: undefined }));
        for (const m of new Set(borrowed)) if (!retained.has(m) && !external.has(m)) gpu.release(m);
    }
    return { current, models };
}

function portable({ def, offsets, paths, columns, parameters }: Stage, data: ModelData<ModelFormat>) {
    return new ComputeModel({
        algorithm: def.name,
        version: def.version ?? 1,
        columns,
        attributes: paths,
        parameters,
        data: offsets ? translateState(def.translation, data, offsets, 1) : data,
    });
}

async function batched(
    gpu: GpuWorkspace,
    plan: Stage[],
    source: ReturnType<typeof numericSource>,
    ids: readonly AutkId[],
    limit: number,
    fitOnly: boolean,
    fitted?: ModelData<ModelFormat>[],
) {
    const rows = ids.length;
    const first = plan[0];
    const { def, paths } = first;
    const models: ComputeModel[] = [];
    const cols = plan[plan.length - 1].columns.length;
    const current: AlgorithmResult = {};
    const width = paths.length;
    function* chunks() {
        for (let start = 0; start < rows; start += limit) yield source.pack(start, Math.min(limit, rows - start));
    }
    if (!fitted) {
        const summary = await gpu.summarizeBatches(chunks(), width);
        if (!def.fitSummary) throw new Error('Expected a batch summary definition.');
        if (def.fitSummary === 'statistics') {
            current.statistics = (await materialize({ gpu, attributes: paths }, { summary })).statistics;
            return { current, models };
        }
        const buffers = await def.fitSummary(gpu, summary);
        const data = (await materialize({ gpu, attributes: paths }, { model: buffers })).model!;
        if (registeredAlgorithm(def.name) !== def) throw new Error('Algorithm registration changed.');
        models.push(portable(first, data));
        if (fitOnly) return { current, models };
        // Keep the learned buffers resident across chunks. The host copy
        // belongs to the portable model returned to the caller.
        first.gpuFitted = buffers;
        fitted = [data];
    }
    const values = new Float64Array(rows * cols);
    const shared = Object.values(first.gpuFitted ?? {});
    let offset = 0;
    for (const batch of chunks()) {
        const result = await gpu[internal]().scope(shared, async (child) => {
            const firstRow = offset / cols;
            const input = bindOrder(await child.upload(batch, width), ids.slice(firstRow, firstRow + batch.length / width));
            const { current } = await executeStages(child, plan, { output: input }, { fitted });
            if (!current.output || current.outputs || current.matrices || current.statistics || current.references)
                throw new Error('Batched prediction requires dense row output only.');
            return child.read(current.output);
        });
        values.set(result, offset);
        offset += result.length;
    }
    return { current, models, values };
}

export async function runStages<G extends Geometry | null>(
    params: PipelineParams<G>,
    steps: readonly PipelineStep[],
    fitted?: ModelData<ModelFormat>[],
    fitOnly = false,
) {
    const { signal } = params;
    signal?.throwIfAborted();
    const plan = preparePlan(steps, params.attributes, fitOnly);
    const { def, columns } = plan[plan.length - 1];
    const { def: first, paths } = plan[0];
    const schema = isSchema(first.inputs) ? first.inputs : undefined;
    const collection = snapshotFeatures(params.collection);
    const { features } = collection;
    const weightsInput = params.weights && prepareWeights(collection, {
        ...params.weights,
        normalization: params.weights.normalization ?? def.defaultWeightNormalization,
    });
    if (!features.length) throw new Error('Algorithm requires at least one feature.');
    if (!fitted && def.requiresTarget && !params.target) throw new Error('Expected a target attribute.');
    const targets = typeof params.target === 'string' ? [params.target] : params.target && [...params.target];
    if (targets !== undefined) {
        validateNames(targets);
        if (targets.length !== (def.targetWidth ?? 1)) throw new Error('Unexpected target width.');
    }
    for (const [i, stage] of plan.entries()) {
        if (!stage.def.translation) continue;
        const width = stage.paths.length;
        const offsets = fitted
            ? trainingOffsets(stage.def.translation, fitted[i], width)
            : new Array<number>(width + 1).fill(0);
        // Only the first stage consumes source columns. Later stages already
        // consume the preceding GPU output in its own units.
        if (i > 0) offsets.fill(0, 0, width);
        stage.offsets = offsets;
    }
    const source = schema
        ? undefined
        : numericSource(
              features,
              paths,
              !!first.translation,
              false,
              fitted ? plan[0].offsets?.slice(0, -1) : undefined,
          );
    if (source && plan[0].offsets) plan[0].offsets.splice(0, paths.length, ...source.offsets);
    const last = plan[plan.length - 1];
    const response = targets ? numericSource(features, targets, !!def.translation?.response, true) : undefined;
    if (response && last.offsets && def.translation?.response) last.offsets[last.paths.length] = response.offsets[0];
    const outputOrigin = last.offsets?.[last.paths.length] ?? 0;
    const local = fitted?.map((data, i) => translateState(plan[i].def.translation, data, plan[i].offsets ?? [], -1));
    const width = plan.reduce((n, { def, columns, parameters }) => {
        const prediction = def.independentPredictions;
        const temporary = fitted && typeof prediction === 'function' ? prediction(parameters) : 1;
        if (!Number.isSafeInteger(temporary) || temporary < 1) throw new Error('Invalid prediction width.');
        return Math.max(n, columns.length, temporary);
    }, paths.length);
    const limit = batchRows(width, Number.MAX_SAFE_INTEGER, params.batchSize);
    const supported =
        source &&
        !response &&
        !weightsInput &&
        !plan.some(stage => stage.def.featureReferences?.length) &&
        (fitted
            ? plan.every((s) => s.def.independentPredictions && !isSchema(s.def.inputs))
            : plan.length === 1 && def.fitSummary);
    if (!supported && params.batchSize !== undefined && features.length > params.batchSize)
        throw new Error('Batching is unavailable for this operation. Splitting the input could change the result.');
    const stream = supported && features.length > limit;
    const packed = stream ? undefined : schema ? packFields(features, schema, paths) : source!.pack();
    const targetData = response?.pack();

    return GpuWorkspace.run(async (gpu) => {
        async function fullBatch() {
            const ids = features.map(f => f.autkId);
            const initial: AlgorithmResult =
                packed instanceof Float32Array
                    ? { output: bindOrder(await gpu.upload(packed, paths.length), ids) }
                    : { outputs: await uploadPacked(gpu, { packed: packed!, ids }) };
            const target = targetData ? bindOrder(await gpu.upload(targetData, targets!.length), ids) : undefined;
            // Reuse untouched CPU training rows when exporting sample-based models.
            if (initial.output && packed instanceof Float32Array) gpu[internal]().remember(initial.output, packed);
            if (target && targetData) gpu[internal]().remember(target, targetData);
            const weights = weightsInput && await uploadWeights(gpu, weightsInput);
            const { current, models } = await executeStages(gpu, plan, initial, {
                fitted: local,
                fitOnly,
                target,
                weights,
            });
            return { current, models, values: current.output && !fitOnly ? await gpu.read(current.output) : undefined };
        }
        const {
            current,
            models,
            values: raw,
        } = stream
            ? await batched(gpu, plan, source!, features.map(f => f.autkId), gpu.batchRows(width, limit), fitOnly, local)
            : await fullBatch();
        const { outputs: fields, matrices: independent, metrics = {}, statistics } = current;
        if (statistics && plan.length === 1 && source && first.translation) {
            paths.forEach((path, c) => {
                const stats = statistics[path];
                if (!stats) return;
                const origin = source.offsets[c];
                stats.min += origin;
                stats.max += origin;
                stats.mean += origin;
            });
        }
        if (statistics && Object.values(statistics).some((stats) => !Object.values(stats).every(Number.isFinite)))
            throw new Error('Algorithm produced nonfinite statistics.');
        const values = raw && outputOrigin ? Float64Array.from(raw, (x) => x + outputOrigin) : raw;
        if (
            (values && !values.every(Number.isFinite)) ||
            Object.values(metrics).some((v) => typeof v !== 'boolean' && !Number.isFinite(v))
        )
            throw new Error('Algorithm produced nonfinite results.');
        const outputs: HostFields | undefined = fields && !fitOnly ? await gpu.readFields(fields) : undefined;
        let matrices: Record<string, HostMatrix> | undefined;
        if (independent && !fitOnly) {
            await Promise.all(Object.entries(independent).map(async ([name, m]) => {
                const data = await gpu.read(m);
                if (!data.every(Number.isFinite)) throw new Error('Algorithm produced nonfinite results.');
                (matrices ??= {})[name] = { rows: m.rows, cols: m.cols, kind: m.kind, data };
            }));
        }
        let references: Record<string, ReadonlyMap<AutkId, AutkId | null>> | undefined;
        let attached = outputs;
        if (current.references && !fitOnly) {
            references = {};
            attached = { ...outputs };
            for (const [name, ref] of Object.entries(current.references)) {
                const resolved = await gpu.readReferences(ref);
                references[name] = resolved;
                attached[name] = features.map(feature => resolved.get(feature.autkId)!);
            }
        }
        return {
            collection: attachFields(collection, attached, columns, values),
            references,
            outputs,
            matrices,
            metrics,
            statistics,
            models,
        };
    }, signal);
}

/** Execute a registered definition in a temporary allocation scope. Only selected handles escape. */
async function executeResident(
    parent: GpuWorkspace,
    params: GpuAlgorithmParams,
    fitOnly: boolean,
    learned?: { fitted?: ModelData<ModelFormat>; gpuFitted?: MatrixFields },
) {
    const { algorithm, input, target, parameters = {} } = params;
    const entry = getEntry(algorithm);
    if (!entry) throw new Error('Unknown algorithm: ' + algorithm);
    const def = entry.public;
    const options = optionsFor(def, parameters);
    const schema = isSchema(def.inputs) ? def.inputs : undefined;
    const names = inputNames(def.inputs);
    if (!!input === !!params.inputs || !!schema !== !!params.inputs)
        throw new Error('Expected the algorithm input format declared at registration.');
    const rows = input ? input.rows : validateFields(params.inputs!, schema);
    const width = input ? input.cols : names!.length;
    const source = input ? { input } : { inputs: { ...params.inputs! }, rows };
    const weights = params.weights;
    const attributes = [...(params.attributes ?? names ?? Array.from({ length: width }, (_, i) => 'x' + i))];
    validateNames(attributes);
    if ((input && input.kind !== 'f32') || attributes.length !== width || (names && names.length !== width))
        throw new Error('Expected f32 input matching the algorithm input width.');
    if (target && (target.kind !== 'f32' || target.rows !== rows || target.cols !== (def.targetWidth ?? 1)))
        throw new Error('Expected f32 targets matching the algorithm target width and row count.');
    if (!learned && def.requiresTarget && !target) throw new Error('Expected a target attribute.');
    if (fitOnly && !supportsFit(def)) throw new Error('Algorithm did not produce a reusable model.');
    const requested = Object.freeze({
        output: !fitOnly,
        model: fitOnly || !!params.model,
        metrics: !fitOnly && (def.outputWidth === 0 || !!params.metrics),
    });
    const inputs = [
        ...(input ? [input] : fieldHandles(params.inputs!)),
        ...(target ? [target] : []),
        ...weightHandles(weights),
        ...Object.values(learned?.gpuFitted ?? {}),
    ];
    return parent[internal]().scope(inputs, async (gpu, keep) => {
        const ids = input ? orderOf(input) : fieldOrder(source.inputs!);
        const raw = await entry.execute({
            gpu,
            ...source,
            weights,
            target: target && await align(gpu, target, ids),
            attributes: Object.freeze(attributes),
            parameters: options,
            signal: gpu[internal]().signal,
            requested,
            ...learned,
        });
        const parts = requested.model && raw.model ? splitModel(raw.model, def.modelFormat) : undefined;
        // Fitted GPU models own their training data even if the caller releases the
        // original matrices. Only borrowed fields need a device-local copy.
        if (parts?.buffers) {
            for (const [key, matrix] of Object.entries(parts.buffers)) {
                if (!inputs.includes(matrix)) continue;
                const { rows, cols, kind } = matrix;
                parts.buffers[key] = await gpu.map({ inputs: [matrix], rows, cols, kind, body: 'return x0[i];' });
            }
        }
        const fitted = parts?.state;
        if (fitted && !parts?.buffers) def.validateModel?.(fitted, width, options);
        const result = await deviceResult(gpu, raw, requested, parts, def.modelFormat);
        handles(result).forEach(keep);
        return { result, fitted };
    });
}

export async function runResident(gpu: GpuWorkspace, params: GpuAlgorithmParams): Promise<GpuAlgorithmResult> {
    return (await executeResident(gpu, params, false)).result;
}

export async function fitResident(gpu: GpuWorkspace, params: GpuAlgorithmParams): Promise<GpuFittedModel> {
    const { algorithm, input: training } = params;
    const definition = registeredAlgorithm(algorithm);
    const parameters = parameterSnapshot(params.parameters ?? {});
    const attributes = params.attributes && [...params.attributes];
    const { result, fitted } = await executeResident(gpu, params, true);
    const buffers = result.model;
    const data = buffers ?? {};
    if (!result.model && !fitted) throw new Error('Algorithm did not produce a reusable model.');
    Object.freeze(data);
    const predictResult = async (input: GpuMatrix | GpuFields) => {
        if (registeredAlgorithm(algorithm) !== definition) throw new Error('Algorithm registration changed.');
        if (training && (input as GpuMatrix).cols !== training.cols) throw new Error('Incompatible model input width.');
        const { result } = await executeResident(
            gpu,
            {
                algorithm,
                parameters,
                attributes,
                ...(training ? { input: input as GpuMatrix } : { inputs: input as GpuFields }),
            },
            false,
            {
                fitted: fitted && structuredClone(fitted),
                gpuFitted: buffers && (!fitted || definition?.modelFormat === 'structured') ? data : undefined,
            },
        );
        return result;
    };
    const predict = async (input: GpuMatrix | GpuFields) => {
        const result = await predictResult(input);
        if (!result.output) throw new Error('Expected a prediction matrix. Use predictResult() for named results.');
        return result.output;
    };
    return { data, state: fitted, predictResult, predict, transform: predict };
}
