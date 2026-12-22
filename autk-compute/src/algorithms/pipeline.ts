import { ComputeModel, FittedPredictor } from './model';
import { runStages } from './execution';
import type { Geometry } from 'geojson';
import { parameterSnapshot } from './serialization';
import {
    supportsFit,
    registeredAlgorithm,
    type ModelSnapshot,
    type PipelineParams,
    type PipelineStep,
} from './registry';

export interface PipelineSnapshot {
    version: 1;
    steps: ModelSnapshot[];
}

function checkStep(name: string, last: boolean) {
    const def = registeredAlgorithm(name);
    if (!def) throw new Error('Unknown algorithm: ' + name);
    if (!supportsFit(def)) throw new Error('A pipeline stage must produce a reusable model: ' + name);
    if (!last && def.requiresTarget) throw new Error('Only the final pipeline stage can require a target.');
    return def;
}

/** An ordered sequence of registered estimators. Each stage learns from the previous stage's GPU output. */
export class ComputePipeline {
    private readonly steps: PipelineStep[];
    constructor(steps: readonly PipelineStep[]) {
        if (!Array.isArray(steps) || !steps.length) throw new Error('Expected at least one pipeline stage.');
        this.steps = Array.from(steps, (step, i) => {
            checkStep(step?.algorithm, i === steps.length - 1);
            if (step.outputColumns !== undefined && !Array.isArray(step.outputColumns))
                throw new Error('Expected pipeline column names.');
            return {
                algorithm: step.algorithm,
                parameters: parameterSnapshot(step.parameters === undefined ? {} : step.parameters),
                outputColumns: step.outputColumns && [...step.outputColumns],
                resultField: step.resultField,
            };
        });
    }
    async fit<G extends Geometry | null>(params: PipelineParams<G>) {
        const { models } = await runStages(params, this.steps, undefined, true);
        return new ComputePipelineModel(models);
    }
}

/** A portable pipeline stores the fitted stages in order. Prediction never trains a stage again. */
export class ComputePipelineModel extends FittedPredictor {
    private readonly stages: readonly ComputeModel[];
    constructor(models: readonly ComputeModel[]) {
        super();
        if (!Array.isArray(models) || !models.length) throw new Error('Expected at least one fitted pipeline stage.');
        this.stages = Object.freeze([...models]);
        this.replay().steps.forEach((step, i) => checkStep(step.algorithm, this.stages.length === i + 1));
    }
    protected snapshots() {
        return this.stages.map((stage) => stage.toJSON());
    }
    static fromJSON(snapshot: PipelineSnapshot) {
        if (snapshot?.version !== 1 || !Array.isArray(snapshot.steps))
            throw new Error('Invalid pipeline snapshot or version.');
        return new ComputePipelineModel(Array.from(snapshot.steps, (step) => ComputeModel.fromJSON(step)));
    }
    toJSON(): PipelineSnapshot {
        return { version: 1, steps: this.snapshots() };
    }
}
