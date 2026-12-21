import type { AlgorithmParameters, GpuAlgorithmDefinition, GpuMatrix, GpuWorkspace } from '../../../index';

function options({ alpha = 1, maxIterations = 300, tolerance = 1e-6, output = 'class' }: AlgorithmParameters) {
    if (typeof alpha !== 'number' || !(Math.fround(alpha) > 0) || !Number.isFinite(Math.fround(alpha)))
        throw new RangeError('Expected a positive logistic alpha.');
    if (typeof maxIterations !== 'number' || !Number.isSafeInteger(maxIterations) || maxIterations < 1)
        throw new RangeError('Expected positive integer maxIterations.');
    if (typeof tolerance !== 'number' || !Number.isFinite(tolerance) || tolerance <= 0)
        throw new RangeError('Expected positive tolerance.');
    if (output !== 'class' && output !== 'probability') throw new Error('Expected class or probability output.');
    return { alpha, maxIterations, tolerance, output };
}

// Last coefficient is the intercept in centered coordinates.
function probabilities(gpu: GpuWorkspace, x: GpuMatrix, b: GpuMatrix) {
    return gpu.map({
        inputs: [x, b],
        rows: x.rows,
        cols: 1,
        body: `
        var z=x1[${x.cols}u];
        for(var j=0u;j<${x.cols}u;j++){z+=x0[row*${x.cols}u+j]*x1[j];}
        let e=exp(-abs(z));
        return select(e,1.0,z>=0.0)/(1.0+e);`,
    });
}

// Minimize summed binary log loss + alpha/2 * ||slopes||².
// The trace bound on the Hessian gives a safe step for the mean gradient.
async function optimize(gpu: GpuWorkspace, x: GpuMatrix, y: GpuMatrix, parameters: AlgorithmParameters) {
    const { alpha, tolerance, maxIterations } = options(parameters);
    const { rows, cols } = x;
    const diagnostics = await gpu.map({
        inputs: [x, y],
        rows,
        cols: 3,
        body: `
        if(col==0u){return f32(x1[row]==0.0);}
        if(col==1u){return f32(x1[row]==1.0);}
        var norm=1.0;
        for(var j=0u;j<${cols}u;j++){let a=x0[row*${cols}u+j];norm+=a*a;}
        return norm;`,
    });
    const [zeros, ones, trace] = await gpu.read(await gpu.reduce(diagnostics, 'sum'));
    gpu.release(diagnostics);
    if (!zeros || !ones || zeros + ones !== rows)
        throw new Error('Logistic regression requires both binary classes 0 and 1.');
    if (!Number.isFinite(trace)) throw new Error('Scale predictors before fitting logistic regression.');
    const step = rows / (trace / 4 + alpha);
    const penalty = alpha / rows;
    let iterations = 0;
    const coefficients = await gpu.sequence([x, y], async (gpu) => {
        let b = await gpu.zeros(cols + 1);
        let lookahead = b;
        for (let iter = 1; iter <= maxIterations; iter++) {
            const prediction = await probabilities(gpu, x, lookahead);
            const terms = await gpu.map({
                inputs: [prediction, y, x],
                rows,
                cols: cols + 1,
                body: `
            let residual=x0[row]-x1[row];
            if(col==${cols}u){return residual;}
            return residual*x2[row*${cols}u+col];`,
            });
            gpu.release(prediction);
            const gradient = await gpu.reduce(terms, 'mean');
            gpu.release(terms);
            const derivative = `x0[i]+select(${penalty.toExponential()}*x1[i],0.0,i==${cols}u)`;
            if (iter % 10 === 0 || iter === maxIterations) {
                const magnitude = await gpu.map({
                    inputs: [gradient, lookahead],
                    rows: cols + 1,
                    cols: 1,
                    body: `return abs(${derivative});`,
                });
                const maximum = await gpu.reduce(magnitude, 'max');
                const error = (await gpu.read(maximum))[0];
                gpu.release(magnitude);
                gpu.release(maximum);
                if (error <= tolerance) {
                    iterations = iter;
                    return lookahead;
                }
                if (iter === maxIterations) break;
            }
            const next = await gpu.map({
                inputs: [gradient, lookahead],
                rows: cols + 1,
                cols: 1,
                body: `return x1[i]-${step.toExponential()}*(${derivative});`,
            });
            gpu.release(gradient);
            // Restart momentum periodically. Pass the scalar as data to reuse the compiled shader.
            const k = (iter - 1) % 32;
            const momentum = await gpu.upload(new Float32Array([k / (k + 3)]));
            const extrapolated = await gpu.map({
                inputs: [next, b, momentum],
                rows: cols + 1,
                cols: 1,
                body: 'return x0[i]+x2[0]*(x0[i]-x1[i]);',
            });
            gpu.release(momentum);
            if (lookahead !== b) gpu.release(lookahead);
            gpu.release(b);
            b = next;
            lookahead = extrapolated;
        }
        throw new Error('Logistic regression did not converge. Standardize the inputs or increase maxIterations.');
    });
    return { coefficients, iterations };
}

export const logisticRegression: GpuAlgorithmDefinition = {
    name: 'logistic-regression',
    independentPredictions: true,
    translation: { fields: ['mean'] },
    outputWidth: 1,
    requiresTarget: true,
    validateParameters: options,
    validateModel({ mean, coefficients }, width) {
        if (mean?.length !== width || coefficients?.length !== width + 1)
            throw new Error('Invalid logistic model dimensions.');
    },
    async execute({ gpu, input, target, parameters, requested, gpuFitted, fitted }) {
        let mean: GpuMatrix, centered: GpuMatrix, coefficients: GpuMatrix;
        let iterations = 0;
        if (gpuFitted || fitted) {
            mean = gpuFitted?.mean ?? (await gpu.upload(fitted!.mean, input.cols));
            centered = await gpu.center(input, mean);
            coefficients = gpuFitted?.coefficients ?? (await gpu.upload(Float32Array.from(fitted!.coefficients)));
        } else {
            if (!target) throw new Error('Expected a binary target.');
            ({ mean, centered } = await gpu.moments(input));
            ({ coefficients, iterations } = await optimize(gpu, centered, target, parameters));
        }
        const model = { mean, coefficients };
        if (requested?.output === false) return { model };
        const p = await probabilities(gpu, centered, coefficients);
        const output =
            options(parameters).output === 'probability'
                ? p
                : await gpu.map({ inputs: [p], rows: p.rows, cols: 1, body: 'return f32(x0[i]>0.5);' });
        return { output, model, metrics: iterations ? { iterations } : undefined };
    },
};
