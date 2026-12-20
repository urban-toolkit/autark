import type { AlgorithmContext, AlgorithmDefinition } from './registry';
import { center, moments, readMeans, uploadMeans } from './statistics';

/**
 * Modified Gram-Schmidt on centered, scaled columns. Orthogonalize the
 * response together with the predictors so each projection also updates
 * the right-hand side. No normal equations or CPU matrix solve.
 */
async function fit({ gpu, input, target }: AlgorithmContext) {
    const { rows, cols: p } = input;
    if (!target || rows <= p) throw new Error('Linear regression requires a target and more rows than predictors.');
    const width = p + 1;
    const augmented = await gpu.map({
        inputs: [input, target],
        rows,
        cols: width,
        body: `
        if(col==${p}u){return x1[row];}
        return x0[row*${p}u+col];`,
    });
    const { mean, centered, deviation } = await moments(gpu, augmented);
    gpu.release(augmented);
    let residual = await gpu.map({
        inputs: [centered, deviation],
        rows,
        cols: width,
        body: `
        if(col==${p}u){return x0[i];}
        return x0[i]/select(x1[col],1.0,x1[col]==0.0);`,
    });
    gpu.release(centered);

    // Each pivot depends on the previous one. The projections, inner products
    // and residual updates within a pivot are parallel over the full matrix.
    const factors = [];
    for (let j = 0; j < p; j++) {
        const products = await gpu.map({
            inputs: [residual],
            rows,
            cols: width,
            body: `
            return x0[i]*x0[row*${width}u+${j}u];`,
        });
        const dots = await gpu.reduce(products, 'mean');
        gpu.release(products);
        const factor = await gpu.map({
            inputs: [dots],
            rows: 1,
            cols: width,
            body: `
            let norm2=x0[${j}u];
            if(col==${j}u){return norm2;}
            return x0[col]/max(norm2,1e-10);`,
        });
        gpu.release(dots);
        factors.push(factor);
        const next = await gpu.map({
            inputs: [residual, factor],
            rows,
            cols: width,
            body: `
            if(col<=${j}u){return x0[i];}
            return x0[i]-x0[row*${width}u+${j}u]*x1[col];`,
        });
        gpu.release(residual);
        residual = next;
    }
    gpu.release(residual);

    // Reduce the known terms of each triangular equation across the GPU.
    let solution = await gpu.upload(new Float32Array(p + 1), p + 1);
    for (let j = p - 1; j >= 0; j--) {
        const terms = await gpu.map({
            inputs: [solution, factors[j]],
            rows: p,
            cols: 1,
            body: `
            return select(0.0,x0[i]*x1[i],i>${j}u);`,
        });
        const sum = await gpu.reduce(terms, 'sum');
        const next = await gpu.map({
            inputs: [solution, factors[j], sum],
            rows: 1,
            cols: width,
            body: `
            if(i==${p}u){return max(x0[i],select(0.0,1.0,x1[${j}u]<=1e-10));}
            if(i==${j}u){return x1[${p}u]-x2[0];}
            return x0[i];`,
        });
        for (const tmp of [terms, sum, solution, factors[j]]) gpu.release(tmp);
        solution = next;
    }
    const slopes = await gpu.map({
        inputs: [solution, deviation],
        rows: 1,
        cols: p,
        body: 'return x0[i]/select(x1[i],1.0,x1[i]==0.0);',
    });
    const terms = await gpu.map({
        inputs: [slopes, mean],
        rows: p,
        cols: 2,
        body: `return x0[row]*x1[col*${width}u+row];`,
    });
    const sum = await gpu.reduce(terms, 'sum');
    const parameters = await gpu.map({
        inputs: [slopes, mean, sum, solution],
        rows: 1,
        cols: p + 2,
        body: `
        if(i<${p}u){return x0[i];}
        if(i==${p}u){return (x1[i]-x2[0])+(x1[i+${width}u]-x2[1]);}
        return x3[${p}u];`,
    });
    const result = await gpu.read(parameters);
    if (result[p + 1] !== 0) throw new Error('Rank-deficient or ill-conditioned predictors.');
    return {
        slopes,
        mean,
        model: {
            coefficients: Array.from(result.slice(0, p)),
            intercept: [result[p]],
            means: await readMeans(gpu, mean),
        },
    };
}

export const linearRegression: AlgorithmDefinition = {
    name: 'linear-regression',
    requiresTarget: true,
    validateModel(data, width) {
        if (data.coefficients?.length !== width || data.intercept?.length !== 1 || data.means?.length !== width + 1)
            throw new Error('Invalid linear regression model.');
    },
    async execute(ctx) {
        const { gpu, input, target, fitted } = ctx;
        const { rows, cols } = input;
        const { slopes, mean, model } = fitted
            ? {
                  slopes: await gpu.upload(Float32Array.from(fitted.coefficients), cols),
                  mean: await uploadMeans(gpu, fitted.means),
                  model: fitted,
              }
            : await fit(ctx);
        // Predict around the training means to avoid cancellation at a large offset.
        const centered = await center(gpu, input, mean);
        const output = await gpu.map({
            inputs: [centered, slopes, mean],
            rows,
            cols: 1,
            body: `
            var y=x2[${2 * cols + 1}u];
            for(var j=0u;j<${cols}u;j++){
                y+=x0[row*${cols}u+j]*x1[j];
            }
            return x2[${cols}u]+y;`,
        });
        gpu.release(centered);
        if (!target) return { output, model };
        const responseDelta = await gpu.map({
            inputs: [target, mean],
            rows,
            cols: 1,
            body: `return x0[i]-x1[${cols}u];`,
        });
        const squares = await gpu.map({
            inputs: [target, output, mean, responseDelta],
            rows,
            cols: 2,
            body: `
            let centered=x3[row]-x2[${2 * cols + 1}u];
            let d=select(x0[row]-x1[row],centered,col==1u);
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
        const [rmse, rSquared] = await gpu.read(scores);
        return { output, model, metrics: { rmse, rSquared } };
    },
};
