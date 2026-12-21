import type { AlgorithmParameters, GpuAlgorithmDefinition, GpuMatrix } from '../../../index';

function options({ k = 2, seed = 42, tolerance = 0.0001, maxIterations = 100 }: AlgorithmParameters) {
    if (typeof k !== 'number' || !Number.isSafeInteger(k) || k < 1) throw new Error('Invalid k.');
    if (
        typeof maxIterations !== 'number' ||
        typeof tolerance !== 'number' ||
        typeof seed !== 'number' ||
        !Number.isSafeInteger(maxIterations) ||
        maxIterations < 1 ||
        !Number.isFinite(tolerance) ||
        tolerance < 0 ||
        !Number.isSafeInteger(seed)
    )
        throw new Error('Invalid K-means parameters.');
    return { k, seed, tolerance, maxIterations };
}

/** Lloyd iterations with deterministic sampling without replacement and stable ties. */
export const kmeans: GpuAlgorithmDefinition = {
    name: 'kmeans',
    outputWidth: 1,
    validateParameters: options,
    validateModel(data, width, parameters) {
        const { k } = options(parameters);
        if (data.centroids?.length !== k * width) throw new Error('Invalid centroid shape.');
    },
    async execute({ gpu, input, parameters, fitted, gpuFitted, requested }) {
        const { rows, cols } = input;
        const { k, seed, tolerance, maxIterations } = options(parameters);
        if (fitted ? fitted.centroids?.length !== k * cols : !gpuFitted && k > rows)
            throw new Error('Invalid k or centroid shape.');
        let centers: GpuMatrix;
        if (gpuFitted) centers = gpuFitted.centroids;
        else if (fitted) centers = await gpu.upload(Float32Array.from(fitted.centroids), cols);
        else {
            let state = seed >>> 0;
            const indices = Uint32Array.from({ length: rows }, (_, i) => i);
            for (let i = 0; i < k; i++) {
                state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
                const j = i + Math.floor((state / 4294967296) * (rows - i));
                [indices[i], indices[j]] = [indices[j], indices[i]];
            }
            const selected = await gpu.upload(indices.subarray(0, k));
            centers = await gpu.gather(input, selected);
            gpu.release(selected);
        }
        const assign = () => gpu.nearestNeighbors(input, { reference: centers });
        let iterations = 0,
            converged = false;
        while (!gpuFitted && !fitted && iterations < maxIterations) {
            const labels = await assign();
            // Sum local offsets to avoid losing small differences at projected-coordinate magnitudes.
            // Empty groups have zero mean offset, so they keep their previous centers.
            const offsets = await gpu.map({
                inputs: [input, labels, centers],
                rows,
                cols,
                body: `return x0[i]-x2[x1[row]*${cols}u+col];`,
            });
            const shift = await gpu.reduce(offsets, 'mean', { labels, count: k });
            gpu.release(offsets);
            const updated = await gpu.map({
                inputs: [centers, shift],
                rows: k,
                cols,
                body: 'return x0[i]+x1[i];',
            });
            gpu.release(shift);
            const movement = await gpu.squaredDistances(updated, centers);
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
        const model = { centroids: centers };
        if (requested?.output === false) return { model };
        const output = await assign();
        if (requested?.metrics === false) return { output, model };
        const errors = await gpu.squaredDistances(input, centers, output);
        const inertia = await gpu.reduce(errors, 'sum');
        return {
            output,
            model,
            metrics: { iterations, converged, inertia },
        };
    },
};
