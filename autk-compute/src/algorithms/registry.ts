import type { FeatureCollection, Geometry } from 'geojson';
import { ensureAutkIds, valueAtPath } from '@urban-toolkit/autk-core';
import { GpuWorkspace, type GpuMatrix } from '../runtime/workspace';
import { standardize, descriptiveStatistics, type ColumnStatistics } from './statistics';
import { kmeans } from './kmeans';
import { linearRegression } from './regression';

export type ModelData = Record<string, number[]>;
export interface AlgorithmContext {
    gpu: GpuWorkspace;
    input: GpuMatrix;
    target?: GpuMatrix;
    attributes: readonly string[];
    parameters: Readonly<Record<string, number>>;
    /** Present when applying an existing model. */
    fitted?: ModelData;
    signal?: AbortSignal;
}
export interface AlgorithmDefinition {
    name: string;
    version?: number;
    /** Required bindings in column order, for algorithms with named inputs. */
    inputs?: readonly string[];
    requiresTarget?: boolean;
    validateModel?(data: ModelData, width: number, parameters: Readonly<Record<string, number>>): void;
    defaultColumns?(attributes: readonly string[]): string[];
    execute(context: AlgorithmContext): Promise<{
        output?: GpuMatrix;
        statistics?: Record<string, ColumnStatistics>;
        model?: ModelData;
        metrics?: Record<string, number | boolean>;
    }>;
}
export interface AlgorithmParams<G extends Geometry | null = Geometry | null> {
    algorithm: string;
    collection: FeatureCollection<G>;
    attributes: readonly string[] | Record<string, string>;
    parameters?: Record<string, number>;
    target?: string;
    resultField?: string;
    outputColumns?: readonly string[];
    signal?: AbortSignal;
}
export interface ModelSnapshot {
    algorithm: string;
    version: number;
    attributes: string[];
    columns: string[];
    parameters: Record<string, number>;
    data: ModelData;
}

const definitions = new Map<string, Readonly<AlgorithmDefinition>>();
export function checkAlgorithm(def: AlgorithmDefinition): void {
    if (
        !def ||
        typeof def.name !== 'string' ||
        !/^[a-zA-Z][\w.-]*$/.test(def.name) ||
        typeof def.execute !== 'function'
    )
        throw new Error('Expected an algorithm name and execute function.');
    if (def.version !== undefined && (!Number.isSafeInteger(def.version) || def.version < 1))
        throw new Error('Invalid algorithm version.');
    if (def.inputs) validateNames(def.inputs);
    if (def.validateModel !== undefined && typeof def.validateModel !== 'function')
        throw new Error('Expected a model validator.');
    if (def.defaultColumns !== undefined && typeof def.defaultColumns !== 'function')
        throw new Error('Expected a defaultColumns function.');
}
function validateNames(names: readonly string[]) {
    if (
        !Array.isArray(names) ||
        !names.length ||
        new Set(names).size !== names.length ||
        names.some((n) => typeof n !== 'string' || !n.trim() || n === '__proto__')
    )
        throw new Error('Expected distinct, nonempty field names.');
}
export function registerAlgorithm(def: AlgorithmDefinition) {
    checkAlgorithm(def);
    if (definitions.has(def.name)) throw new Error('Algorithm already registered: ' + def.name);
    definitions.set(
        def.name,
        Object.freeze({ ...def, execute: def.execute, inputs: def.inputs && Object.freeze([...def.inputs]) }),
    );
}
export function registeredAlgorithm(name: string) {
    return definitions.get(name);
}
export function hasRegisteredAlgorithm(name: string) {
    return definitions.has(name);
}
registerAlgorithm(standardize);
registerAlgorithm(kmeans);
registerAlgorithm(descriptiveStatistics);
registerAlgorithm(linearRegression);
const reserved = new Set(definitions.keys());
export function unregisterAlgorithm(name: string) {
    if (reserved.has(name)) throw new Error('Built-in algorithm names are reserved.');
    return definitions.delete(name);
}

function validateParameters(params: Record<string, number>) {
    if (!params || typeof params !== 'object' || Array.isArray(params) || !Object.values(params).every(Number.isFinite))
        throw new Error('Expected finite algorithm parameters.');
}

/** Device-independent parameters. Applying a model always uses its original column order. */
export class ComputeModel {
    private readonly snapshot: ModelSnapshot;
    constructor(snapshot: ModelSnapshot) {
        if (
            !snapshot ||
            (registeredAlgorithm(snapshot.algorithm)?.version ?? 1) !== snapshot.version ||
            !hasRegisteredAlgorithm(snapshot.algorithm)
        )
            throw new Error('Unknown algorithm or incompatible model version.');
        validateNames(snapshot.attributes);
        validateNames(snapshot.columns);
        validateParameters(snapshot.parameters);
        if (
            !snapshot.data ||
            typeof snapshot.data !== 'object' ||
            Array.isArray(snapshot.data) ||
            Object.getPrototypeOf(snapshot.data) !== Object.prototype ||
            !Object.values(snapshot.data).every(
                (values) =>
                    Array.isArray(values) && values.every((x) => Number.isFinite(Math.fround(x)) && Number.isFinite(x)),
            )
        )
            throw new Error('Invalid model data.');
        const definition = registeredAlgorithm(snapshot.algorithm)!;
        definition.validateModel?.(snapshot.data, snapshot.attributes.length, snapshot.parameters);
        this.snapshot = structuredClone(snapshot);
    }
    static fromJSON(snapshot: ModelSnapshot) {
        return new ComputeModel(snapshot);
    }
    toJSON() {
        return structuredClone(this.snapshot);
    }
    async predict<G extends Geometry | null>(collection: FeatureCollection<G>, signal?: AbortSignal) {
        const s = this.toJSON();
        if ((registeredAlgorithm(s.algorithm)?.version ?? 1) !== s.version)
            throw new Error('Incompatible model version.');
        return (
            await runAlgorithm(
                {
                    algorithm: s.algorithm,
                    collection,
                    attributes: s.attributes,
                    parameters: s.parameters,
                    outputColumns: s.columns,
                    signal,
                },
                s.data,
            )
        ).collection;
    }
    transform<G extends Geometry | null>(collection: FeatureCollection<G>, signal?: AbortSignal) {
        return this.predict(collection, signal);
    }
}

export async function runAlgorithm<G extends Geometry | null>(params: AlgorithmParams<G>, fitted?: ModelData) {
    const { algorithm, collection, attributes, parameters = {}, signal } = params;
    const def = registeredAlgorithm(algorithm);
    if (!def) throw new Error('Unknown algorithm: ' + algorithm);
    signal?.throwIfAborted();
    validateParameters(parameters);
    const paths = Array.isArray(attributes)
        ? [...attributes]
        : (def.inputs ?? Object.keys(attributes)).map((n) => (attributes as Record<string, string>)[n]);
    validateNames(paths);
    if (def.inputs && paths.length !== def.inputs.length) throw new Error('Unexpected algorithm input width.');
    if (params.outputColumns && params.resultField !== undefined)
        throw new Error('Choose outputColumns or resultField.');
    const columns = params.outputColumns
        ? [...params.outputColumns]
        : params.resultField !== undefined
          ? [params.resultField]
          : (def.defaultColumns?.(paths) ?? [algorithm]);
    validateNames(columns);
    ensureAutkIds(collection);
    const features = [...collection.features];
    if (!features.length) throw new Error('Algorithm requires at least one feature.');
    if (!fitted && def.requiresTarget && !params.target) throw new Error('Expected a target attribute.');
    if (params.target !== undefined && (!params.target || typeof params.target !== 'string'))
        throw new Error('Invalid target attribute.');
    const response = params.target ? new Float32Array(features.length) : undefined;
    if (response)
        features.forEach((f, i) => {
            const key = params.target!;
            const y = valueAtPath(f, key.startsWith('properties.') ? key : 'properties.' + key);
            if (typeof y !== 'number' || !Number.isFinite(Math.fround(y)))
                throw new Error('Expected a finite target at feature ' + i);
            response[i] = y;
        });
    const data = new Float32Array(features.length * paths.length);
    features.forEach((f, i) =>
        paths.forEach((path, c) => {
            const v = valueAtPath(f, path.startsWith('properties.') ? path : 'properties.' + path);
            if (typeof v !== 'number' || !Number.isFinite(Math.fround(v)))
                throw new Error(`Expected finite numeric ${path} at feature ${i}.`);
            data[i * paths.length + c] = v;
        }),
    );
    const options = Object.freeze({ ...parameters });
    return GpuWorkspace.run(async (gpu) => {
        const input = await gpu.upload(data, paths.length);
        const target = response ? await gpu.upload(response) : undefined;
        const {
            output,
            metrics = {},
            model,
            statistics,
        } = await def.execute({
            gpu,
            input,
            target,
            attributes: Object.freeze(paths),
            parameters: options,
            fitted,
            signal,
        });
        if (!output && !statistics) throw new Error('Algorithm produced no results.');
        if (statistics && Object.values(statistics).some((stats) => !Object.values(stats).every(Number.isFinite)))
            throw new Error('Algorithm produced nonfinite statistics.');
        if (output && (output.rows !== features.length || output.cols !== columns.length))
            throw new Error('Algorithm output shape does not match result columns.');
        const values = output ? await gpu.read(output) : undefined;
        if (
            (values && !values.every(Number.isFinite)) ||
            Object.values(metrics).some((v) => typeof v !== 'boolean' && !Number.isFinite(v))
        )
            throw new Error('Algorithm produced nonfinite results.');
        const enriched = values
            ? features.map((f, i) => {
                  const compute = { ...f.properties?.compute };
                  columns.forEach((field, c) => (compute[field] = values[i * columns.length + c]));
                  return { ...f, properties: { ...f.properties, compute } };
              })
            : features;
        return {
            collection: { ...collection, features: enriched } as FeatureCollection<G>,
            metrics,
            statistics,
            model: model
                ? new ComputeModel({
                      algorithm,
                      version: def.version ?? 1,
                      columns,
                      attributes: paths,
                      parameters: options,
                      data: model,
                  })
                : undefined,
        };
    }, signal);
}
