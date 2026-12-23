import { ComputeGpgpu, ComputeRender, type FeatureDirectionalResult } from '@urban-toolkit/autk-compute';
import { ensureAutkIds, ColorMapDomainStrategy as Domain } from '@urban-toolkit/autk-core';
import { sample, sun } from './street-samples';
import { downtown, points } from './downtown';
import { choice, report, study } from './study';

study(async (signal) => {
    const city = await downtown(signal);
    const samples: number[][] = [];
    for (const f of city.roads.features) sample(f.geometry, samples);
    const receivers = ensureAutkIds(points(samples));
    city.map.loadCollection('street-shade', { collection: receivers, type: 'points' });
    city.map.updateRenderInfo('street-shade', { pointSize: 11, isColorMap: true });
    city.map.updateColorMap('street-shade', {
        colorMap: {
            type: 'sequential',
            colors: ['#ffc74a', '#ca7890', '#431475'],
            domainSpec: { type: Domain.USER, params: [0, 360] },
        },
    });
    const scene = await new ComputeRender().prepare({ ...city, receivers });
    signal.addEventListener('abort', () => void scene.dispose());
    const cache = new Map<string, Awaited<ReturnType<ComputeGpgpu['reduceFeatureRuns']>>>();
    // API in focus
    async function analyze(season: string) {
        const tilt = season === 'Equinox' ? 0 : season === 'June solstice' ? 23.44 : -23.44;
        const directions = Array.from({ length: 24 }, (_, i) => sun(9 + (i + 0.5) / 4, tilt));
        // At the equinox the path follows a great circle, so each half can
        // use a shared projection plane. Solstices use explicit directions.
        const chunks: FeatureDirectionalResult[] = [];
        for (const half of [directions.slice(0, 12), directions.slice(12)]) {
            const result = await scene.run({
                sampling:
                    tilt === 0
                        ? { type: 'directional-interval', start: half[0], end: half[11], samples: 12 }
                        : { type: 'directions', directions: half },
                resolution: 1024,
                biasMeters: 1,
                signal,
            });
            chunks.push(result);
        }
        // Keep a continuous run intact when it crosses solar noon.
        return new ComputeGpgpu().reduceFeatureRuns(chunks, signal);
    }
    // Display
    return async () => {
        const season = choice('season');
        if (!cache.has(season)) cache.set(season, await analyze(season));
        const totals = cache.get(season)!;
        const metric = choice('measure') === 'Total shade' ? 'count' : 'longestRun';
        const minutes = receivers.features.map(f => {
            const duration = 15 * totals.get(f.autkId)![metric];
            f.properties!.minutes = duration;
            return duration;
        });
        city.map.updateThematic('street-shade', { collection: receivers, property: 'properties.minutes' });
        city.map.draw();
        const mean = minutes.reduce((a, b) => a + b, 0) / minutes.length;
        report(
            Math.round(mean) + ' min',
            'mean across sampled points',
            [
                ['No shade', String(minutes.filter((v) => !v).length), '#ffc74a'],
                ['Under 3 hours', String(minutes.filter((v) => v > 0 && v < 180).length), '#d6947c'],
                ['3 to 6 hours', String(minutes.filter((v) => v >= 180).length), '#431475'],
            ],
            minutes.length.toLocaleString() + ' locations · 24 observations each',
        );
    };
});
