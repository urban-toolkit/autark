import type { AlgorithmParameters, AlgorithmContext, GpuAlgorithmDefinition } from '../../../index';

function penalty({ alpha = 1 }: AlgorithmParameters) {
    if (typeof alpha !== 'number' || !(Math.fround(alpha) > 0) || !Number.isFinite(Math.fround(alpha)))
        throw new RangeError('Expected a positive ridge alpha.');
    return alpha;
}

async function fit({ gpu, input, target }: AlgorithmContext, alpha: number) {
    if (!target || (!alpha && input.rows <= input.cols))
        throw new Error('Linear regression requires a target and more rows than predictors.');
    const { coefficients, mean, intercept, rankDeficient } = await gpu.leastSquares(input, target, {
        center: true,
        alpha,
    });
    if ((await gpu.read(rankDeficient))[0]) throw new Error('Rank-deficient or ill-conditioned predictors.');
    // Preserve the existing one-row coefficient layout for fitted models.
    return { coefficients: await gpu.transpose(coefficients), means: mean, intercept };
}

function regression(name: string, ridge: boolean): GpuAlgorithmDefinition {
    return {
        name,
        validateParameters: ridge ? penalty : undefined,
        independentPredictions: true,
        translation: { fields: ['means'], response: 'means', slopes: 'coefficients' },
        outputWidth: 1,
        requiresTarget: true,
        validateModel(data, width) {
            if (data.coefficients?.length !== width || data.intercept?.length !== 1 || data.means?.length !== width + 1)
                throw new Error('Invalid linear regression model.');
        },
        async execute(ctx) {
            const { gpu, input, target, fitted, gpuFitted, requested } = ctx;
            const { rows, cols } = input;
            const model =
                gpuFitted ??
                (fitted
                    ? {
                          coefficients: await gpu.upload(Float32Array.from(fitted.coefficients), cols),
                          means: await gpu.upload(fitted.means, cols + 1),
                          intercept: await gpu.upload(Float32Array.from(fitted.intercept)),
                      }
                    : await fit(ctx, ridge ? penalty(ctx.parameters) : 0));
            const { coefficients: slopes, means: mean } = model;
            if (requested?.output === false) return { model };
            // Predict around the training means to avoid cancellation at a large offset.
            const centered = await gpu.center(input, mean);
            const predicted = await gpu.multiply(centered, await gpu.transpose(slopes));
            const output = await gpu.uncenter(predicted, mean, cols);
            gpu.release(centered);
            gpu.release(predicted);
            if (!target || requested?.metrics === false) return { output, model };
            const responseDelta = await gpu.center(target, mean, cols);
            const squares = await gpu.map({
                inputs: [target, output, responseDelta],
                rows,
                cols: 2,
                body: `
            let d=select(x0[row]-x1[row],x2[row],col==1u);
            return d*d;`,
            });
            const values = await gpu.reduce(squares, 'mean');
            const scores = await gpu.map({
                inputs: [values],
                rows: 1,
                cols: 2,
                body: `
            if(i==0u){return sqrt(x0[0]);}
            if(x0[1]==0.0){return select(0.0,1.0,x0[0]==0.0);}
            return 1.0-x0[0]/x0[1];`,
            });
            const metric = (index: number) =>
                gpu.map({ inputs: [scores], rows: 1, cols: 1, body: `return x0[${index}u];` });
            const [rmse, rSquared] = await Promise.all([metric(0), metric(1)]);
            return { output, model, metrics: { rmse, rSquared } };
        },
    };
}
export const linearRegression = regression('linear-regression', false);
export const ridgeRegression = regression('ridge-regression', true);
