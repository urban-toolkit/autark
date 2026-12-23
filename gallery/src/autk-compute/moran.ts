import {
    AutkComputeEngine,
    registerAlgorithm,
    registeredAlgorithm,
    unregisterAlgorithm,
} from '@urban-toolkit/autk-compute';
import { AutkPlot } from '@urban-toolkit/autk-plot';
import { choice, data, host, report, study } from './study';
import { adjacentCells, taxiCells } from './taxi-cells';

study(async (signal) => {
    const collection = taxiCells(await data('manhattan-taxi-trips.csv'));
    const engine = new AutkComputeEngine();
    let plot: AutkPlot | undefined;
    registerAlgorithm({
        name: 'gallery.moran-with-lag',
        async execute(ctx) {
            const { metrics } = await registeredAlgorithm('moran-i')!.execute(ctx);
            // Reuse the same graph to show the local averages behind the statistic.
            return { metrics, output: await ctx.gpu.spatialLag(ctx.input, ctx.weights!) };
        },
    });
    signal.addEventListener('abort', () => unregisterAlgorithm('gallery.moran-with-lag'));
    signal.addEventListener('abort', () => plot?.destroy());
    return async () => {
        const field = choice('measure') === 'Fare' ? 'fare' : 'minutes';
        const neighbors = adjacentCells(collection, choice('links') === 'Edges and corners');
        // API in focus
        const result = await engine.run({
            algorithm: 'gallery.moran-with-lag',
            collection,
            attributes: [field],
            weights: { neighbors },
            parameters: { permutations: 999, seed: 73, alternative: 'greater' },
            resultField: 'nearby',
            signal,
        });
        // Display
        const index = Number(result.metrics.moranI);
        const probability = Number(result.metrics.pValue);
        const features = result.collection.features
            .filter(f => neighbors.get(f.autkId)!.length)
            .map(f => ({ ...f, properties: { cell: f.properties![field], nearby: f.properties!.compute.nearby } }));
        const unit = field === 'fare' ? 'USD' : 'min';
        plot?.destroy();
        plot = new AutkPlot(host(), {
            type: 'scatterplot',
            collection: { type: 'FeatureCollection', features },
            width: 'auto',
            height: 440,
            attributes: { axis: ['cell', 'nearby'] },
            labels: {
                title: 'Manhattan pickups · 2015',
                axis: [`Cell mean (${unit})`, `Mean of adjacent cells (${unit})`],
            },
            margins: { top: 24, right: 22, bottom: 58, left: 64 },
            style: { radius: 4 },
        });
        const n = collection.features.length;
        report(
            index.toFixed(4),
            'Global Moran’s I',
            [
                ['Upper-tail p-value', probability.toFixed(3)],
                ['Random expectation', (-1 / (n - 1)).toFixed(4)],
                ['Cells in test', String(n)],
                ['Isolated cells', String(n - features.length)],
            ],
            `${features.length} cells with neighbors plotted · 999 permutations · Seed 73`,
        );
    };
});
