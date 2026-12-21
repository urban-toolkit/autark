import { csvParse } from 'd3-dsv';
import { AutkComputeEngine, registerAlgorithm, unregisterAlgorithm } from '@urban-toolkit/autk-compute';
import { AutkPlot } from '@urban-toolkit/autk-plot';
import { lonLatToCrs } from '@urban-toolkit/autk-core';
import { choice, data, host, report, study } from './study';

study(async (signal) => {
    const rows = csvParse(await data('manhattan-taxi-trips.csv'));
    const features = rows.map((r) => {
        const [x, y] = lonLatToCrs('EPSG:32618', +r.pickup_lon, +r.pickup_lat);
        const [u, v] = lonLatToCrs('EPSG:32618', +r.dropoff_lon, +r.dropoff_lat);
        const km = Math.hypot(x - u, y - v) / 1000;
        return {
            type: 'Feature' as const,
            geometry: null,
            properties: { km, peak: Number(+r.hour >= 16 && +r.hour < 20), long: Number(+r.duration_sec >= 900) },
        };
    });
    const training = { type: 'FeatureCollection' as const, features: features.filter((_, i) => i % 5 !== 0) };
    const testing = { type: 'FeatureCollection' as const, features: features.filter((_, i) => i % 5 === 0) };
    const engine = new AutkComputeEngine();
    // This scoring rule lives in the example. It uses only public Compute operations.
    registerAlgorithm({
        name: 'gallery.brier',
        inputs: ['probability', 'actual'],
        outputWidth: 0,
        async execute({ gpu, input }) {
            const squared = await gpu.map({
                inputs: [input],
                rows: input.rows,
                cols: 1,
                body: 'let d=x0[2u*i]-x0[2u*i+1u]; return d*d;',
            });
            return { metrics: { brier: await gpu.reduce(squared, 'mean') } };
        },
    });
    let plot: AutkPlot | undefined;
    signal.addEventListener('abort', () => {
        plot?.destroy();
        unregisterAlgorithm('gallery.brier');
    });
    const correlation = await engine.run({
        algorithm: 'correlation-matrix',
        collection: training,
        attributes: ['km', 'long'],
        signal,
    });
    const prevalence = training.features.reduce((s, f) => s + f.properties.long, 0) / training.features.length;
    const baseline =
        testing.features.reduce((s, f) => s + (prevalence - f.properties.long) ** 2, 0) / testing.features.length;
    return async () => {
        const logistic = choice('model') === 'Logistic';
        const attributes = choice('predictors') === 'Distance' ? ['km'] : ['km', 'peak'];
        // API in focus
        const model = await engine
            .pipeline([
                { algorithm: 'min-max' },
                {
                    algorithm: logistic ? 'logistic-regression' : 'ridge-regression',
                    resultField: 'estimate',
                    parameters: logistic ? { output: 'probability', maxIterations: 900 } : { alpha: 1 },
                },
            ])
            .fit({ collection: training, attributes, target: 'long', signal });
        const predicted = await model.predict(testing, signal);
        // Clip the linear estimates to the probability range for the comparison.
        const scored = {
            type: 'FeatureCollection' as const,
            features: predicted.features.map((f) => ({
                type: 'Feature' as const,
                geometry: null,
                properties: {
                    actual: Number(f.properties!.long),
                    probability: Math.min(1, Math.max(0, Number(f.properties!.compute.estimate))),
                },
            })),
        };
        const { metrics } = await engine.run({
            algorithm: 'gallery.brier',
            collection: scored,
            attributes: ['probability', 'actual'],
            signal,
        });
        // Display
        const bins = Array.from({ length: 10 }, (_, i) => ({ range: i * 10 + '–' + (i + 1) * 10, total: 0, long: 0 }));
        for (const { properties: p } of scored.features) {
            const bin = bins[Math.min(9, Math.floor(p.probability * 10))];
            bin.total++;
            bin.long += p.actual;
        }
        plot?.destroy();
        plot = new AutkPlot(host(), {
            type: 'barchart',
            width: 'auto',
            height: 410,
            collection: {
                type: 'FeatureCollection',
                features: bins
                    .filter((b) => b.total)
                    .map((b) => ({
                        type: 'Feature',
                        geometry: null,
                        properties: { range: b.range, observed: (100 * b.long) / b.total, count: b.total },
                    })),
            },
            attributes: { axis: ['range', 'observed'], color: 'observed' },
            style: { colorMap: { type: 'sequential', colors: ['#98cfd0', '#0d6976'] } },
            labels: { title: 'Held-out rides · Nonempty bins', axis: ['Predicted probability (%)', 'Long rides (%)'] },
            margins: { top: 28, right: 20, bottom: 60, left: 65 },
        });
        report(
            Number(metrics.brier).toFixed(5),
            'Brier score · lower is better',
            [
                ['Constant baseline', baseline.toFixed(5)],
                ['Distance correlation', correlation.matrices!.correlation.data[1].toFixed(3)],
                ['Training rides', String(training.features.length)],
                ['Held-out rides', String(testing.features.length)],
            ],
            'Bars show how often rides lasted at least 15 minutes in each prediction range.',
        );
    };
});
