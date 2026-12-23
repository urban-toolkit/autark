import { modelSnapshot, type ModelData, type ModelFormat } from './serialization';

import { validateNames, type GpuFields } from '../workspace/stdlib/data/feature-fields';
import { handles, type GpuAlgorithmResult } from './resident';
import type { FeatureCollection, Geometry } from 'geojson';
import { GpuWorkspace, internal, type GpuMatrix } from '../workspace/workspace';
import { isMatrix } from '../workspace/runtime/handles';
import {
    supportsFit,
    registeredAlgorithm,
    validateShape,
    optionsFor,
    type Registered,
    type ModelSnapshot,
} from './registry';
import { preparePlan, executeStages, runStages, nextAttributes } from './execution';

function checkedSnapshot<F extends ModelFormat>(s: ModelSnapshot<F>): ModelSnapshot<F> {
    const def = s && registeredAlgorithm(s.algorithm);
    if (!def || (def.version ?? 1) !== s.version) throw new Error('Unknown algorithm or incompatible model version.');
    validateNames(s.attributes);
    validateNames(s.columns);
    const parameters = optionsFor(def, s.parameters);
    const data = modelSnapshot(s.data, def.modelFormat) as ModelData<F>;
    validateShape(def, s.attributes.length, s.columns.length, parameters);
    if (!supportsFit(def)) throw new Error('Algorithm does not produce a reusable model.');
    def.validateModel?.(data, s.attributes.length, parameters);
    return {
        algorithm: s.algorithm,
        version: s.version,
        attributes: [...s.attributes],
        columns: [...s.columns],
        parameters,
        data,
    };
}

/** @inline */
type PredictionOptions = AbortSignal | { signal?: AbortSignal; batchSize?: number };

export abstract class FittedPredictor {
    protected abstract snapshots(): ModelSnapshot[];

    protected replay() {
        const steps = this.snapshots();
        for (const [i, step] of steps.entries()) {
            const def = registeredAlgorithm(step.algorithm);
            if (!def || !supportsFit(def) || (def.version ?? 1) !== step.version)
                throw new Error('Unknown algorithm or incompatible model version.');
            if (i > 0) checkConnection(def, steps[i - 1], step);
        }
        return {
            attributes: steps[0].attributes,
            steps: steps.map(({ algorithm, parameters, columns }) => ({
                algorithm,
                parameters,
                outputColumns: columns,
            })),
            fitted: steps.map((step) => step.data),
        };
    }

    /** Apply the portable weights to existing workspace inputs and retain only the final outputs. */
    async predictGpu(gpu: GpuWorkspace, input: GpuMatrix | GpuFields): Promise<GpuAlgorithmResult> {
        const { steps, attributes, fitted } = this.replay();
        const plan = preparePlan(steps, attributes, false);
        const initial = isMatrix(input) ? { output: input as GpuMatrix } : { outputs: input as GpuFields };
        const borrowed = handles(initial);
        return gpu[internal]().scope(borrowed, async (scope, keep) => {
            const { current } = await executeStages(scope, plan, initial, { fitted, borrowed });
            const result = { ...current, model: undefined };
            handles(result).forEach(keep);
            return result;
        });
    }

    async predictResult<G extends Geometry | null>(collection: FeatureCollection<G>, options?: PredictionOptions) {
        const { signal, batchSize } =
            options && 'aborted' in options ? { signal: options, batchSize: undefined } : (options ?? {});
        signal?.throwIfAborted();
        const { steps, attributes, fitted } = this.replay();
        const {
            collection: predictions,
            references,
            outputs,
            matrices,
            metrics,
            statistics,
        } = await runStages({ collection, attributes, signal, batchSize }, steps, fitted);
        return { collection: predictions, references, outputs, matrices, metrics, statistics, model: undefined };
    }
    async predict<G extends Geometry | null>(collection: FeatureCollection<G>, options?: PredictionOptions) {
        return (await this.predictResult(collection, options)).collection;
    }
    transform<G extends Geometry | null>(collection: FeatureCollection<G>, options?: PredictionOptions) {
        return this.predict(collection, options);
    }
}

/** Device-independent parameters. Applying a model always uses its original column order. */
export class ComputeModel<F extends ModelFormat = ModelFormat> extends FittedPredictor {
    private readonly snapshot: ModelSnapshot<F>;
    constructor(snapshot: ModelSnapshot<F>) {
        super();
        this.snapshot = checkedSnapshot(snapshot);
    }
    static fromJSON<F extends ModelFormat>(snapshot: ModelSnapshot<F>) {
        return new ComputeModel<F>(snapshot);
    }
    get data() {
        return structuredClone(this.snapshot.data);
    }
    toJSON() {
        return structuredClone(this.snapshot);
    }
    protected snapshots() {
        return [this.toJSON()];
    }
}

function checkConnection(def: Registered, previous: ModelSnapshot, step: ModelSnapshot) {
    const expected = nextAttributes(def, previous.columns);
    if (expected.length !== step.attributes.length || expected.some((name, j) => name !== step.attributes[j]))
        throw new Error('Incompatible pipeline stage bindings for ' + step.algorithm);
}
