import type { AlgorithmDefinition } from './registry';
import type { GpuMatrix } from '../runtime/workspace';

/** Lloyd iterations with deterministic sampling without replacement and stable ties. */
export const kmeans: AlgorithmDefinition = {
    name: 'kmeans',
    validateModel(data, width, { k = 2 }) {
        if (!Number.isSafeInteger(k) || k < 1 || data.centroids?.length !== k * width)
            throw new Error('Invalid centroid shape.');
    },
    async execute({ gpu, input, parameters, fitted }) {
        const { rows, cols } = input;
        const { k = 2, seed = 42, tolerance = 0.0001, maxIterations = 100 } = parameters;
        if (
            !Number.isSafeInteger(k) ||
            k < 1 ||
            (!fitted && k > rows) ||
            (fitted && fitted.centroids?.length !== k * cols)
        )
            throw new Error('Invalid k or centroid shape.');
        if (!Number.isSafeInteger(maxIterations) || maxIterations < 1 || tolerance < 0 || !Number.isSafeInteger(seed))
            throw new Error('Invalid K-means parameters.');
        let centers: GpuMatrix;
        if (fitted) centers = await gpu.upload(Float32Array.from(fitted.centroids), cols);
        else {
            let state = seed >>> 0;
            const indices = Uint32Array.from({ length: rows }, (_, i) => i);
            for (let i = 0; i < k; i++) {
                state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
                const j = i + Math.floor((state / 4294967296) * (rows - i));
                [indices[i], indices[j]] = [indices[j], indices[i]];
            }
            const selected = await gpu.upload(indices.subarray(0, k));
            centers = await gpu.map({
                inputs: [input, selected],
                rows: k,
                cols,
                body: `return x0[x1[row]*${cols}u+col];`,
            });
        }
        const distance = `
            var d=0.0;
            for(var j=0u;j<${cols}u;j++){
                let delta=x0[row*${cols}u+j]-x1[c*${cols}u+j];
                d+=delta*delta;
            }`;
        const assign = () =>
            gpu.map({
                inputs: [input, centers],
                rows,
                cols: 1,
                kind: 'u32',
                body: `
            var best=3.402823e38;
            var label=0u;
            for(var c=0u;c<${k}u;c++){
                ${distance}
                if(d<best){best=d;label=c;}
            }
            return label;`,
            });
        let iterations = 0,
            converged = false;
        while (!fitted && iterations < maxIterations) {
            const labels = await assign();
            // An empty cluster keeps its previous center.
            const updated = await gpu.reduce(input, 'mean', { labels, count: k, fallback: centers });
            const movement = await gpu.map({
                inputs: [updated, centers],
                rows: k,
                cols: 1,
                body: `let c=row; ${distance} return d;`,
            });
            const maximum = await gpu.reduce(movement, 'max');
            const displacement = (await gpu.read(maximum))[0];
            for (const temporary of [centers, labels, movement, maximum]) gpu.release(temporary);
            centers = updated;
            iterations++;
            if (Math.sqrt(displacement) <= tolerance) {
                converged = true;
                break;
            }
        }
        const output = await assign();
        const errors = await gpu.map({
            inputs: [input, centers, output],
            rows,
            cols: 1,
            body: `let c=x2[row]; ${distance} return d;`,
        });
        const inertia = (await gpu.read(await gpu.reduce(errors, 'sum')))[0];
        return {
            output,
            model: { centroids: Array.from(await gpu.read(centers)) },
            metrics: { iterations, converged, inertia },
        };
    },
};
