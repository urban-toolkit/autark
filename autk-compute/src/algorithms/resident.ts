import { referenceMatrix, type GpuFeatureReferences } from '../workspace/stdlib/graph/feature-references';
import type { GpuSpatialWeights } from '../workspace/stdlib/spatial/weights';
import {
    modelSnapshot,
    type ModelFormat,
    type AlgorithmParameters,
    type PortableValue,
    type ModelMatrix,
    type ModelTensor,
} from './serialization';
import { fieldHandles, type GpuFields } from '../workspace/stdlib/data/feature-fields';
import type { AlgorithmContext, AlgorithmDefinition, InputBindings } from './registry';
import { internal, type GpuMatrix, type GpuWorkspace } from '../workspace/workspace';
import type { ModelData } from './serialization';
import { isMatrix } from '../workspace/runtime/handles';
import type { ColumnStatistics } from './builtin/statistics/descriptive';

export type MatrixFields = Record<string, GpuMatrix>;
export type GpuAlgorithmParams = ({ input: GpuMatrix; inputs?: never } | { inputs: GpuFields; input?: never }) & {
    algorithm: string;
    weights?: GpuSpatialWeights;
    target?: GpuMatrix;
    attributes?: readonly string[];
    parameters?: AlgorithmParameters;
    /** Include model buffers or diagnostics in addition to row output. */
    model?: boolean;
    metrics?: boolean;
};

export type { GpuStatistics } from '../workspace/stdlib/statistics/batches';
import type { GpuStatistics } from '../workspace/stdlib/statistics/batches';

export interface GpuAlgorithmResult {
    output?: GpuMatrix;
    outputs?: GpuFields;
    matrices?: MatrixFields;
    references?: Record<string, GpuFeatureReferences>;
    model?: MatrixFields;
    /** Portable metadata accompanying a structured device model. */
    state?: ModelData<'structured'>;
    metrics?: Record<string, number | boolean | GpuMatrix>;
    summary?: GpuStatistics;
    /** Existing extensions can return a JavaScript summary directly. */
    statistics?: Record<string, ColumnStatistics>;
}

/** A type alias for a definition that returns matrices from the same execute callback. */
export type GpuAlgorithmDefinition<
    I extends InputBindings = readonly string[],
    F extends ModelFormat = 'numeric',
> = AlgorithmDefinition<F extends 'structured' ? RawResult : GpuAlgorithmResult, I, F>;
/** @inline */
export type RawResult = Omit<GpuAlgorithmResult, 'model' | 'state'> & {
    model?: Record<string, PortableValue | GpuMatrix>;
};
/** @inline */
export type Definition = AlgorithmDefinition<RawResult, InputBindings, ModelFormat>;

export function splitModel(model: NonNullable<RawResult['model']>, format: ModelFormat = 'numeric') {
    const entries = Object.entries(model);
    const device = entries.filter((v): v is [string, GpuMatrix] => isMatrix(v[1]));
    if (!device.length) return { state: modelSnapshot(model as ModelData<ModelFormat>, format) };
    if (device.length !== entries.length && format !== 'structured')
        throw new Error('Mixed model fields require a structured model.');
    const host = entries.filter((v): v is [string, PortableValue] => !isMatrix(v[1]));
    return {
        buffers: Object.fromEntries(device),
        state: host.length ? modelSnapshot(Object.fromEntries(host), format) : undefined,
    };
}

function isShaped(value: PortableValue): value is ModelMatrix | ModelTensor {
    return (
        typeof value === 'object' &&
        value !== null &&
        'type' in value &&
        (value.type === 'matrix' || value.type === 'tensor')
    );
}

/** A structured model uses the same named GPU buffers on replay and during local inference. */
export async function restoreBuffers(gpu: GpuWorkspace, state?: ModelData<'structured'>, buffers?: MatrixFields) {
    const fields: MatrixFields = { ...buffers };
    for (const [name, value] of Object.entries(state ?? {})) {
        if (!isShaped(value)) continue;
        const cols = value.type === 'matrix' ? value.cols : value.shape[value.shape.length - 1];
        fields[name] = await gpu.upload(value.kind === 'u32' ? Uint32Array.from(value.data) : value.data, cols);
    }
    return Object.keys(fields).length ? fields : undefined;
}

/** Materialize only requested fields. Keep the row matrix on the device until the caller needs it. */
export async function materialize(
    ctx: Pick<AlgorithmContext, 'gpu' | 'attributes' | 'requested'>,
    result: RawResult,
    format: ModelFormat = 'numeric',
) {
    const { gpu, attributes, requested } = ctx;
    const metrics: Record<string, number | boolean> = {};
    if (requested?.metrics !== false) {
        for (const [name, value] of Object.entries(result.metrics ?? {})) {
            metrics[name] = typeof value === 'object' ? (await gpu.read(value))[0] : value;
        }
    }
    let model: ModelData<ModelFormat> | undefined;
    if (requested?.model !== false && result.model) {
        const { state, buffers } = splitModel(result.model, format);
        const fields = await Promise.all(
            Object.entries(buffers ?? {}).map(async ([name, matrix]) => {
                const data = Array.from(gpu[internal]().original(matrix) ?? (await gpu.read(matrix)));
                const value =
                    format === 'structured'
                        ? { type: 'matrix', rows: matrix.rows, cols: matrix.cols, kind: matrix.kind, data }
                        : data;
                return [name, value] as const;
            }),
        );
        model = { ...state, ...Object.fromEntries(fields) };
    }
    let statistics = result.statistics;
    if (requested?.output !== false && 'summary' in result && result.summary) {
        const s = result.summary;
        const [min, max, variance, standardDeviation, mean] = await Promise.all([
            gpu.read(s.min),
            gpu.read(s.max),
            gpu.read(s.variance),
            gpu.read(s.standardDeviation),
            gpu.read(s.mean),
        ]);
        statistics = Object.fromEntries(
            attributes.map((key, i) => [
                key,
                {
                    count: s.count,
                    min: min[i],
                    max: max[i],
                    mean: mean[i],
                    variance: variance[i],
                    standardDeviation: standardDeviation[i],
                },
            ]),
        );
    }
    return { output: result.output, outputs: result.outputs, matrices: result.matrices, references: result.references, model, metrics, statistics };
}

export interface GpuFittedModel {
    readonly data: MatrixFields;
    readonly state?: ModelData<'structured'>;
    predictResult(input: GpuMatrix | GpuFields): Promise<GpuAlgorithmResult>;
    predict(input: GpuMatrix | GpuFields): Promise<GpuMatrix>;
    transform(input: GpuMatrix | GpuFields): Promise<GpuMatrix>;
}

export function handles(result: GpuAlgorithmResult) {
    const values = [
        result.output,
        ...fieldHandles(result.outputs ?? {}),
        ...Object.values(result.matrices ?? {}),
        ...Object.values(result.references ?? {}).map(referenceMatrix),
        ...Object.values(result.model ?? {}),
        ...Object.values(result.metrics ?? {}),
        ...Object.values(result.summary ?? {}),
    ];
    return values.filter((value): value is GpuMatrix => typeof value === 'object' && value !== null);
}

export function deviceOutputs(raw: RawResult) {
    return {
        output: raw.output,
        ...(raw.outputs && { outputs: raw.outputs }),
        ...(raw.matrices && { matrices: raw.matrices }),
        ...(raw.references && { references: raw.references }),
        ...(raw.summary && { summary: raw.summary }),
        statistics: raw.statistics,
    };
}

export async function deviceResult(
    gpu: GpuWorkspace,
    raw: RawResult,
    requested: NonNullable<AlgorithmContext['requested']>,
    parts: ReturnType<typeof splitModel> | undefined,
    format: ModelFormat = 'numeric',
) {
    const result: GpuAlgorithmResult = requested.output ? deviceOutputs(raw) : {};
    if (requested.metrics) result.metrics = raw.metrics;
    if (parts) {
        if (parts.buffers) result.model = parts.buffers;
        if (format === 'structured') {
            result.state = parts.state;
            result.model = await restoreBuffers(gpu, parts.state, parts.buffers);
        } else if (parts.state) {
            result.model = Object.fromEntries(
                await Promise.all(
                    Object.entries(parts.state as ModelData).map(async ([key, data]) => [
                        key,
                        await gpu.upload(Float32Array.from(data)),
                    ]),
                ),
            );
        }
    }
    return result;
}
