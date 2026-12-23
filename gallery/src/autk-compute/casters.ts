import { ComputeRaycast, GpuWorkspace } from '@urban-toolkit/autk-compute';
import { downtown, points } from './downtown';
import { sample, sun } from './street-samples';
import { choice, report, study } from './study';

study(async (signal) => {
    const city = await downtown(signal);
    const samples: number[][] = [];
    for (const road of city.roads.features) sample(road.geometry, samples);
    const origins = points(samples);
    const scene = await new ComputeRaycast().prepare(city);
    signal.addEventListener('abort', () => void scene.dispose());

    return async () => {
        const all = choice('rule') === 'All blockers';
        const start = choice('period') === 'Morning' ? 9 : 12;
        const directions = Array.from({ length: 12 }, (_, i) => sun(start + (i + 0.5) / 4, 0));
        // API in focus
        // Accumulate by building on the GPU and read only the final totals.
        const totals = await GpuWorkspace.run(async (gpu) => {
            const counts = await scene.createFeatureCounts(gpu);
            for (let i = 0; i < directions.length; i += 3) {
                await counts.add({
                    origins,
                    sampling: { type: 'directions', directions: directions.slice(i, i + 3) },
                    query: all ? { type: 'all', distinctBy: 'feature', maxHits: 32 } : { type: 'closest' },
                    signal,
                });
            }
            return counts.read();
        }, signal);
        if (totals.truncated) throw new Error('Increase the distinct building limit before ranking.');
        // Display
        const shaded = totals.blockedCount;
        const leaders = totals.features
            .filter(({ value }) => value > 0)
            .sort((a, b) => b.value - a.value)
            .slice(0, 6);
        city.highlight(leaders.map(({ autkId }) => autkId));
        city.map.draw();
        report(
            ((100 * shaded) / (samples.length * directions.length)).toFixed(1) + '%',
            'of street observations in shade',
            leaders.map(({ autkId, value }) => [city.name(autkId), ((100 * value) / shaded).toFixed(1) + '%']),
            shaded.toLocaleString() + ' shaded rays · ' + choice('rule'),
        );
    };
});
