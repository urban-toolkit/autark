import { align, orderOf, permutation } from '../workspace/stdlib/data/feature-order';
import { referenceMatrix, type GpuFeatureReferences } from '../workspace/stdlib/graph/feature-references';
import { knnRegression, knnClassification } from './builtin/neighbors/knn';
import { dbscan } from './builtin/clustering/dbscan';
import { parameterSnapshot, type ModelData, type ModelFormat, type AlgorithmParameters } from './serialization';

import {
    alignFields,
    fieldOrder,
    freezeSchema,
    validateFields,
    validateNames,
    type FieldSchema,
    type GpuFields,
} from '../workspace/stdlib/data/feature-fields';
import { materialize, type Definition, type RawResult, type MatrixFields, type GpuStatistics } from './resident';
import type { FeatureCollection, Geometry } from 'geojson';
import type { GpuWorkspace, GpuMatrix } from '../workspace/workspace';
import { descriptiveStatistics, type ColumnStatistics } from './builtin/statistics/descriptive';
import { kmeans } from './builtin/clustering/kmeans';
import { shortestPath, multiSourceShortestPath } from './builtin/graph/shortest-path';
import { logisticRegression } from './builtin/classification/logistic';
import { minMax } from './builtin/statistics/min-max';
import { correlationMatrix } from './builtin/statistics/correlation';
import { kde } from './builtin/spatial/kde';
import { ridgeRegression, linearRegression } from './builtin/regression/linear';
import { pca } from './builtin/dimensionality/pca';
import { moranI } from './builtin/spatial/moran';
import type { GpuSpatialWeights, SpatialWeightsOptions } from '../workspace/stdlib/spatial/weights';
import { standardize } from './builtin/statistics/standardize';

export interface AlgorithmContext<F extends ModelFormat = 'numeric'> {
    gpu: GpuWorkspace;
    /** Optional sparse relation aligned with the input rows. */
    weights?: GpuSpatialWeights;
    input: GpuMatrix;
    target?: GpuMatrix;
    attributes: readonly string[];
    parameters: AlgorithmParameters;
    /** Present when applying an existing model. */
    fitted?: ModelData<F>;
    /** Learned device matrices, including top-level matrix and tensor fields on structured replay. */
    gpuFitted?: MatrixFields;
    /** Optional work the caller will consume. Defaults to all fields for direct calls. */
    requested?: Readonly<{ output: boolean; model: boolean; metrics: boolean }>;
    signal?: AbortSignal;
}
export type InputBindings = readonly string[] | FieldSchema;
export type StructuredAlgorithmContext<S extends FieldSchema = FieldSchema, F extends ModelFormat = 'numeric'> = Omit<
    AlgorithmContext<F>,
    'input'
> & {
    inputs: GpuFields<S>;
    rows: number;
};
type Context<I extends InputBindings, F extends ModelFormat = ModelFormat> = I extends FieldSchema
    ? StructuredAlgorithmContext<I, F>
    : AlgorithmContext<F>;
export interface AlgorithmResult {
    output?: GpuMatrix;
    outputs?: GpuFields;
    matrices?: MatrixFields;
    references?: Record<string, GpuFeatureReferences>;
    statistics?: Record<string, ColumnStatistics>;
    model?: ModelData<ModelFormat>;
    metrics?: Record<string, number | boolean>;
}

/** One definition per algorithm. The default result type preserves existing host extensions. */
export interface AlgorithmDefinition<
    Result = AlgorithmResult,
    I extends InputBindings = readonly string[],
    F extends ModelFormat = 'numeric',
> {
    name: string;
    version?: number;
    /** Required bindings in column order, for algorithms with named inputs. */
    inputs?: I;
    /** Supervised target columns in the order supplied by the caller. Defaults to one. */
    targetWidth?: number;
    requiresTarget?: boolean;
    /** Set false for a run-only analysis that returns row results without a reusable model. */
    supportsFit?: boolean;
    /** Opt in for translation-invariant dense calculations. These model fields
     * contain rows in input units and are restored on export. A response field
     * stores one numeric target per row, or the final column of a shared field. */
    translation?: { fields: readonly string[]; response?: string; slopes?: string };
    /** Each prediction depends on its own input row and the fitted state only.
     * A function also declares the width of a per-row temporary, such as k neighbors. */
    independentPredictions?: boolean | ((parameters: AlgorithmParameters) => number);
    /** Return global statistics directly or learn a dense model from them. */
    fitSummary?: 'statistics' | ((gpu: GpuWorkspace, summary: GpuStatistics) => Promise<MatrixFields>);
    /** Names returned in references. Collection runs resolve each match to an AutkId or null. */
    featureReferences?: readonly string[];
    /** Default when constructing weights from a collection. Costs should preserve their original units. */
    defaultWeightNormalization?: 'none' | 'row';
    /** A fixed or parameter-dependent output width, 'input' for one per attribute, or 0 for summaries. */
    outputWidth?: number | 'input' | ((width: number, parameters: AlgorithmParameters) => number);
    /** Numeric arrays by default. Structured models also support nested JSON and shaped arrays. */
    modelFormat?: F;
    validateParameters?(parameters: AlgorithmParameters): void;
    validateModel?(data: ModelData<F>, width: number, parameters: AlgorithmParameters): void;
    defaultColumns?(attributes: readonly string[], parameters?: AlgorithmParameters): string[];
    /** Receives an {@link AlgorithmContext} for numeric columns or a {@link StructuredAlgorithmContext} for a field schema. */
    execute(context: Context<I, F>): Promise<Result>;
}
export interface AlgorithmParams<G extends Geometry | null = Geometry | null> {
    algorithm: string;
    /** Upper bound for rows per batch on operations supporting bounded execution. */
    batchSize?: number;
    collection: FeatureCollection<G>;
    /** Build a neighborhood for the input collection. */
    weights?: SpatialWeightsOptions;
    /** Defaults to schema names and the feature geometry for structured definitions. */
    attributes?: readonly string[] | Record<string, string>;
    parameters?: AlgorithmParameters;
    target?: string | readonly string[];
    resultField?: string;
    outputColumns?: readonly string[];
    signal?: AbortSignal;
}
export interface ModelSnapshot<F extends ModelFormat = ModelFormat> {
    algorithm: string;
    version: number;
    attributes: string[];
    columns: string[];
    parameters: AlgorithmParameters;
    data: ModelData<F>;
}

export function isSchema(inputs?: InputBindings): inputs is FieldSchema {
    return inputs !== undefined && !Array.isArray(inputs);
}
export function inputNames(inputs?: InputBindings) {
    return isSchema(inputs) ? Object.keys(inputs) : inputs;
}
/** @inline */
export type Registered = AlgorithmDefinition<AlgorithmResult, InputBindings, ModelFormat>;
const definitions = new Map<string, { public: Readonly<Registered>; execute: Definition['execute'] }>();
export function checkAlgorithm(def: Definition): void {
    if (
        !def ||
        typeof def.name !== 'string' ||
        !/^[a-zA-Z][\w.-]*$/.test(def.name) ||
        typeof def.execute !== 'function'
    )
        throw new Error('Expected an algorithm name and execute function.');
    if (def.featureReferences !== undefined) validateNames(def.featureReferences);
    if (def.version !== undefined && (!Number.isSafeInteger(def.version) || def.version < 1))
        throw new Error('Invalid algorithm version.');
    if (
        def.independentPredictions !== undefined &&
        typeof def.independentPredictions !== 'boolean' &&
        typeof def.independentPredictions !== 'function'
    )
        throw new Error('Invalid independentPredictions flag.');
    if (
        def.fitSummary !== undefined &&
        ((def.fitSummary === 'statistics'
            ? def.outputWidth !== 0
            : typeof def.fitSummary !== 'function' || !def.independentPredictions) ||
            def.requiresTarget ||
            isSchema(def.inputs) ||
            def.modelFormat === 'structured')
    )
        throw new Error('Expected independent numeric predictions for batch fitting.');
    if (def.translation !== undefined) {
        const spec = def.translation;
        if (
            !spec ||
            isSchema(def.inputs) ||
            def.modelFormat === 'structured' ||
            !Array.isArray(spec.fields) ||
            (spec.response !== undefined && (!def.requiresTarget || (def.targetWidth ?? 1) !== 1)) ||
            (spec.slopes !== undefined && !spec.response)
        )
            throw new Error('Invalid translation contract.');
        if (spec.fields.length) validateNames(spec.fields);
        for (const field of [spec.response, spec.slopes]) if (field !== undefined) validateNames([field]);
    }
    if (isSchema(def.inputs)) freezeSchema(def.inputs);
    else if (def.inputs !== undefined) validateNames(def.inputs);
    if (def.targetWidth !== undefined && (!Number.isSafeInteger(def.targetWidth) || def.targetWidth < 1))
        throw new Error('Invalid algorithm target width.');
    if (def.requiresTarget !== undefined && typeof def.requiresTarget !== 'boolean')
        throw new Error('Expected a boolean requiresTarget flag.');
    if (def.supportsFit !== undefined && typeof def.supportsFit !== 'boolean')
        throw new Error('Expected a boolean supportsFit flag.');
    if (
        def.defaultWeightNormalization !== undefined &&
        def.defaultWeightNormalization !== 'none' &&
        def.defaultWeightNormalization !== 'row'
    )
        throw new Error('Expected a weight normalization of none or row.');
    const width = def.outputWidth;
    if (
        width !== undefined &&
        width !== 'input' &&
        typeof width !== 'function' &&
        (!Number.isSafeInteger(width) || width < 0)
    )
        throw new Error('Invalid algorithm output width.');
    if (def.modelFormat !== undefined && !['numeric', 'structured'].includes(def.modelFormat))
        throw new Error('Invalid model format.');
    if (def.validateParameters !== undefined && typeof def.validateParameters !== 'function')
        throw new Error('Expected a parameter validator.');
    if (def.validateModel !== undefined && typeof def.validateModel !== 'function')
        throw new Error('Expected a model validator.');
    if (def.defaultColumns !== undefined && typeof def.defaultColumns !== 'function')
        throw new Error('Expected a defaultColumns function.');
}
export function registerAlgorithm<const I extends InputBindings = readonly string[], F extends ModelFormat = 'numeric'>(
    definition: AlgorithmDefinition<RawResult, I, F>,
) {
    const def = definition as Definition;
    checkAlgorithm(def);
    if (definitions.has(def.name)) throw new Error('Algorithm already registered: ' + def.name);
    const implementation = def.execute;
    // Validate the same raw result before either host materialization or handle transfer.
    const execute: Definition['execute'] = async (ctx) => {
        const rows = 'input' in ctx ? ctx.input.rows : ctx.rows;
        const width = 'input' in ctx ? ctx.input.cols : ctx.attributes.length;
        const ids = 'input' in ctx ? orderOf(ctx.input) : fieldOrder(ctx.inputs);
        const aligned = 'input' in ctx ? ctx : { ...ctx, inputs: await alignFields(ctx.gpu, ctx.inputs) };
        const result = { ...await implementation.call(exposed, aligned) };
        if (result.outputs) validateFields(result.outputs, undefined, rows);
        if (result.outputs && ids) result.outputs = await alignFields(ctx.gpu, result.outputs, ids);
        if (result.matrices) validateNames(Object.keys(result.matrices));
        const names = exposed.featureReferences ?? [];
        if (Object.keys(result.references ?? {}).length !== names.length)
            throw new Error('Expected exactly the declared feature references.');
        for (const name of names) {
            const ref = result.references?.[name];
            if (!ref || referenceMatrix(ref).rows !== rows || result.outputs?.[name] || result.matrices?.[name])
                throw new Error('Expected distinct feature references for ' + name);
            permutation(orderOf(referenceMatrix(ref)), ids);
        }
        const { output } = result;
        const summary = 'summary' in result ? result.summary : undefined;
        const scalarSummary = exposed.outputWidth === 0 && result.metrics && Object.keys(result.metrics).length;
        if (
            ctx.requested?.output !== false &&
            !output &&
            (!(result.statistics || summary || result.outputs || result.matrices || result.references || scalarSummary) ||
                exposed.outputWidth)
        )
            throw new Error('Algorithm produced no results.');
        if (output) {
            validateShape(exposed, width, output.cols, ctx.parameters);
            if (output.rows !== rows) throw new Error('Algorithm output row count does not match input.');
            if (ids) result.output = await align(ctx.gpu, output, ids);
        }
        if (summary) {
            const { min, max, variance, standardDeviation, mean } = summary;
            if (
                summary.count !== rows ||
                mean.rows !== 1 ||
                mean.kind !== 'f32' ||
                mean.cols !== width ||
                [min, max, variance, standardDeviation].some((m) => m.rows !== 1 || m.cols !== width)
            )
                throw new Error('Summary shape does not match algorithm input.');
        }
        for (const metric of Object.values(result.metrics ?? {})) {
            if (typeof metric === 'object' && metric.rows * metric.cols !== 1)
                throw new Error('Expected a scalar metric.');
        }
        return result;
    };
    const exposed: Registered = Object.freeze({
        ...def,
        ...(def.featureReferences && { featureReferences: Object.freeze([...def.featureReferences]) }),
        ...(def.translation && {
            translation: Object.freeze({ ...def.translation, fields: Object.freeze([...def.translation.fields]) }),
        }),
        async execute(ctx: Context<InputBindings>) {
            return materialize(ctx, await execute(ctx), exposed.modelFormat);
        },
        validateParameters: def.validateParameters,
        validateModel: def.validateModel,
        defaultColumns: def.defaultColumns,
        inputs: isSchema(def.inputs) ? freezeSchema(def.inputs) : def.inputs && Object.freeze([...def.inputs]),
    });
    definitions.set(def.name, { public: exposed, execute });
}
export function registeredAlgorithm(name: string) {
    return definitions.get(name)?.public;
}
/** Snapshot of the shared registry in registration order, including custom definitions. */
export function listAlgorithms() {
    return Array.from(definitions.values(), (entry) => entry.public);
}
export function hasRegisteredAlgorithm(name: string) {
    return definitions.has(name);
}
registerAlgorithm(standardize);
registerAlgorithm(kmeans);
registerAlgorithm(descriptiveStatistics);
registerAlgorithm(linearRegression);
registerAlgorithm(pca);
registerAlgorithm(moranI);
registerAlgorithm(knnRegression);
registerAlgorithm(knnClassification);
registerAlgorithm(dbscan);
registerAlgorithm(minMax);
registerAlgorithm(correlationMatrix);
registerAlgorithm(kde);
registerAlgorithm(ridgeRegression);
registerAlgorithm(logisticRegression);
registerAlgorithm(shortestPath);
registerAlgorithm(multiSourceShortestPath);
const reserved = new Set(definitions.keys());
export function unregisterAlgorithm(name: string) {
    if (reserved.has(name)) throw new Error('Built-in algorithm names are reserved.');
    return definitions.delete(name);
}

export function validateShape(def: Definition, inputs: number, outputs: number, parameters: AlgorithmParameters) {
    if (def.inputs && inputs !== inputNames(def.inputs)!.length) throw new Error('Unexpected algorithm input width.');
    const width =
        typeof def.outputWidth === 'function'
            ? def.outputWidth(inputs, parameters)
            : def.outputWidth === 'input'
              ? inputs
              : def.outputWidth;
    if (typeof def.outputWidth === 'function' && (!Number.isSafeInteger(width) || !width || width < 1))
        throw new Error('Dynamic output width must be a positive integer.');
    if (width !== undefined && width !== outputs) throw new Error(`Expected ${width} result columns for ${def.name}.`);
}

export function optionsFor(def: Registered, parameters: AlgorithmParameters) {
    const options = parameterSnapshot(parameters);
    def.validateParameters?.(options);
    return options;
}

export type PipelineStep = Pick<AlgorithmParams, 'algorithm' | 'parameters' | 'outputColumns' | 'resultField'>;
export type PipelineParams<G extends Geometry | null = Geometry | null> = Pick<
    AlgorithmParams<G>,
    'collection' | 'attributes' | 'target' | 'signal' | 'weights' | 'batchSize'
>;
/** @inline */
export type FormatFor<A extends string> = A extends
    | 'logistic-regression'
    | 'min-max'
    | 'ridge-regression'
    | 'kde'
    | 'standardize'
    | 'linear-regression'
    | 'kmeans'
    | 'pca'
    | 'knn-regression'
    | 'knn-classification'
    ? 'numeric'
    : ModelFormat;

export function getEntry(name: string) {
    return definitions.get(name);
}

export function supportsFit(def: Registered) {
    return def.outputWidth !== 0 && def.supportsFit !== false;
}
