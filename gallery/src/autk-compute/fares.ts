import { AutkComputeEngine, ComputeModel } from '@urban-toolkit/autk-compute';
import { choice, report, study } from './study';
import { colors, rides, scatter } from './trips';

study(async (signal) => {
    const trips = await rides();
    const training = { ...trips, features: trips.features.filter((_, i) => i % 5 !== 0) };
    const testing = { ...trips, features: trips.features.filter((_, i) => i % 5 === 0) };
    // A constant median minimizes absolute error on the training set.
    const fares = training.features.map((row) => Number(row.properties!.fare)).sort((a, b) => a - b);
    const median = (fares[Math.floor((fares.length - 1) / 2)] + fares[Math.floor(fares.length / 2)]) / 2;
    const baseline =
        testing.features.reduce((sum, row) => sum + Math.abs(row.properties!.fare - median), 0) /
        testing.features.length;
    const draw = scatter(signal);
    const engine = new AutkComputeEngine();
    return async () => {
        const inputs = choice('inputs');
        const attributes =
            inputs === 'Distance only' ? ['km'] : inputs === 'Duration only' ? ['minutes'] : ['km', 'minutes'];
        // API in focus
        const trained = await engine.run({
            algorithm: 'linear-regression',
            collection: training,
            attributes,
            target: 'fare',
            resultField: 'estimate',
            signal,
        });
        // Only the fitted parameters cross the boundary between training and prediction.
        const saved = trained.model!.toJSON();
        const predicted = await ComputeModel.fromJSON(saved).predict(testing, signal);
        const errors = await engine.gpgpuPipeline({
            collection: predicted,
            variableMapping: { actual: 'fare', estimate: 'compute.estimate' },
            wgslBody: 'return abs(actual - estimate);',
            resultField: 'error',
        });
        const stats = await engine.run({
            algorithm: 'descriptive-statistics',
            collection: errors,
            attributes: ['compute.error'],
            signal,
        });
        // Display
        const summary = stats.statistics!['compute.error'];
        const labels = ['Underestimate', 'Overestimate'];
        for (const row of predicted.features) {
            const p = row.properties!;
            p.prediction = p.compute.estimate;
            p.category = labels[p.prediction < p.fare ? 0 : 1];
        }
        draw(predicted, ['fare', 'prediction'], ['Recorded fare ($)', 'Predicted fare ($)'], labels);
        report(
            '$' + summary.mean.toFixed(2),
            'mean absolute error on held-out rides',
            [
                ['Median baseline MAE', '$' + baseline.toFixed(2)],
                ['Error std. deviation', '$' + summary.standardDeviation.toFixed(2)],
                ['Largest error', '$' + summary.max.toFixed(2)],
                ['Training R²', Number(trained.metrics.rSquared).toFixed(3)],
                ...attributes.map((field, i): [string, string] => [
                    field === 'km' ? 'Per kilometer' : 'Per minute',
                    '$' + saved.data.coefficients[i].toFixed(2),
                ]),
                ['Below recorded', 'Under', colors[0]],
                ['Above recorded', 'Over', colors[1]],
            ],
            training.features.length.toLocaleString() +
                ' training · ' +
                summary.count.toLocaleString() +
                ' held out · Positive fares',
        );
    };
});
