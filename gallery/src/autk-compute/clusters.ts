import {
    AutkComputeEngine,
    registerAlgorithm,
    registeredAlgorithm,
    unregisterAlgorithm,
} from '@urban-toolkit/autk-compute';
import { choice, number, report, study } from './study';
import { rides, colors, scatter } from './trips';

study(async (signal) => {
    const collection = await rides();
    const engine = new AutkComputeEngine();
    const draw = scatter(signal);
    // API in focus
    registerAlgorithm({
        name: 'ride-profiles',
        async execute(ctx) {
            const scaled = await registeredAlgorithm('standardize')!.execute(ctx);
            const fit = await registeredAlgorithm('kmeans')!.execute({ ...ctx, input: scaled.output! });
            // The labels stay on the device. Use them to reduce the unscaled
            // observations so a profile can be read in kilometers and minutes.
            const k = ctx.parameters.k;
            if (typeof k !== 'number') throw new Error('Expected a cluster count.');
            const groups = { labels: fit.output!, count: k };
            const means = await ctx.gpu.reduce(ctx.input, 'mean', groups);
            const values = await ctx.gpu.read(means);
            const metrics = { ...fit.metrics, ...Object.fromEntries(Array.from(values, (v, i) => ['mean' + i, v])) };
            return { output: fit.output, metrics };
        },
    });
    // Display
    signal.addEventListener('abort', () => unregisterAlgorithm('ride-profiles'));
    return async () => {
        const k = number('groups');
        const attributes = ['km', 'minutes'];
        if (choice('fields') === 'Add metered fare') attributes.push('fare');
        const result = await engine.run({
            algorithm: 'ride-profiles',
            collection,
            attributes,
            parameters: { k, seed: 42 },
            resultField: 'cluster',
            signal,
        });
        const names = Array.from({ length: k }, (_, i) => 'Group ' + (i + 1));
        const sizes = names.map(() => 0);
        for (const f of result.collection.features) {
            const label = f.properties!.compute.cluster;
            f.properties!.category = names[label];
            sizes[label]++;
        }
        draw(result.collection, ['km', 'minutes'], ['Endpoint distance (km)', 'Trip time (min)'], names);
        const mean = (i: number) => Number(result.metrics['mean' + i]).toFixed(1);
        report(
            k + ' clusters',
            String(result.metrics.iterations) +
                ' iterations · ' +
                (result.metrics.converged ? 'Converged' : 'Iteration limit'),
            sizes.map((size, i) => {
                const j = i * attributes.length;
                const fare = attributes.length === 3 ? ' · $' + mean(j + 2) : '';
                return [
                    size.toLocaleString() + ' rides',
                    size ? mean(j) + ' km · ' + mean(j + 1) + ' min' + fare : 'Empty',
                    colors[i],
                ];
            }),
            collection.features.length.toLocaleString() + ' rides with a positive fare · Standardized inputs',
        );
    };
});
