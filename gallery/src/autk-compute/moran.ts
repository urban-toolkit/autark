import { GpuWorkspace, type GpuMatrix } from '@urban-toolkit/autk-compute';
import { AutkPlot } from '@urban-toolkit/autk-plot';
import { choice, data, host, report, study } from './study';
import { adjacentCells, taxiCells } from './taxi-cells';

study(async (signal) => {
    const collection = taxiCells(await data('manhattan-taxi-trips.csv'));
    let plot: AutkPlot | undefined;
    signal.addEventListener('abort', () => plot?.destroy());
    return async () => {
        const field = choice('measure') === 'Fare' ? 'fare' : 'minutes';
        const neighbors = adjacentCells(collection, choice('links') === 'Edges and corners');
        const observations = collection.features.map((f) => f.properties[field]);

        // API in focus
        const { index, probability, averages } = await GpuWorkspace.run(async (gpu) => {
            const input = await gpu.upload(observations);
            const weights = await gpu.spatialWeights({ collection, neighbors });
            const { metrics } = await gpu.run({
                algorithm: 'moran-i',
                input,
                weights,
                parameters: { permutations: 999, seed: 73, alternative: 'greater' },
            });
            // Reuse the same graph to show the local averages behind the statistic.
            const lag = await gpu.spatialLag(input, weights);
            return {
                index: (await gpu.read(metrics!.moranI as GpuMatrix))[0],
                probability: (await gpu.read(metrics!.pValue as GpuMatrix))[0],
                averages: await gpu.read(lag),
            };
        }, signal);
        // Display
        const features = collection.features.flatMap((f, i) =>
            neighbors.get(f.autkId)!.length
                ? [{ ...f, properties: { cell: observations[i], nearby: averages[i] } }]
                : [],
        );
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
        const n = observations.length;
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
