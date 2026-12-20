import { csvParse } from 'd3-dsv';
import { GpuWorkspace } from '@urban-toolkit/autk-compute';
import { ColorMapDomainStrategy } from '@urban-toolkit/autk-core';
import { AutkPlot } from '@urban-toolkit/autk-plot';
import { choice, data, host, report, study } from './study';

study(async (signal) => {
    const records = csvParse(await data('parking.csv'));
    const requests = new Map<string, number[]>();
    for (const row of records) {
        const zip = row['Incident Zip'];
        const time = / (\d+):\d+:\d+ (AM|PM)$/.exec(row['Created Date']);
        if (row['Complaint Type'] !== 'Illegal Parking' || !/^\d{5}$/.test(zip) || !time) continue;
        if (!requests.has(zip)) requests.set(zip, []);
        requests.get(zip)!.push((+time[1] % 12) + (time[2] === 'PM' ? 12 : 0));
    }
    const zones = [...requests.keys()].filter((zip) => requests.get(zip)!.length >= 50).sort();
    const select = document.querySelector<HTMLSelectElement>('#zone')!;
    select.replaceChildren(...zones.map((zip) => new Option(zip, zip)));
    select.value = '11205';
    const n = zones.length;
    const events = Uint32Array.from(zones.flatMap((zip, i) => requests.get(zip)!.map((hour) => 24 * i + hour)));
    // API in focus
    const { counts, scores } = await GpuWorkspace.run(async (gpu) => {
        // Scatter each complaint into its ZIP × hour bin.
        const bins = await gpu.zeros(n, 24, 'u32');
        await gpu.scatter({
            inputs: [await gpu.upload(events)],
            outputs: [bins],
            rows: events.length,
            body: 'atomicAdd(&out0[x0[row]], 1u);',
        });
        // Unit-length rows make their pairwise dot products cosine similarities.
        const squared = await gpu.map({ inputs: [bins], rows: n, cols: 24, body: 'let v = f32(x0[i]); return v * v;' });
        const norms = await gpu.reduce(await gpu.transpose(squared), 'sum');
        const profiles = await gpu.map({
            inputs: [bins, norms],
            rows: n,
            cols: 24,
            body: 'return f32(x0[i]) / sqrt(x1[row]);',
        });
        const similarities = await gpu.multiply(profiles, await gpu.transpose(profiles));
        return { counts: await gpu.read(bins), scores: await gpu.read(similarities) };
    }, signal);
    // Display
    // Selecting another ZIP only needs a row of the cached similarity matrix.
    let plot: AutkPlot | undefined;
    signal.addEventListener('abort', () => plot?.destroy());
    const times = Array.from({ length: 24 }, (_, hour) => '2000-01-01T' + String(hour).padStart(2, '0') + ':00:00Z');
    return async () => {
        const index = zones.indexOf(choice('zone'));
        const neighbors = zones
            .map((_, i) => i)
            .filter((i) => i !== index)
            .sort((a, b) => scores[index * n + b] - scores[index * n + a]);
        const other = choice('match') === 'Most similar' ? neighbors[0] : neighbors[neighbors.length - 1];
        const pair = [index, other];
        const colors = ['#126a82', '#bd4922'] as const;
        const features = pair.map((i) => ({
            type: 'Feature' as const,
            geometry: null,
            properties: {
                zone: zones[i],
                profile: times.map((timestamp, hour) => ({
                    timestamp,
                    value: (100 * counts[24 * i + hour]) / requests.get(zones[i])!.length,
                })),
            },
        }));
        plot?.destroy();
        plot = new AutkPlot(host(), {
            type: 'linechart',
            width: 'auto',
            height: 410,
            collection: { type: 'FeatureCollection', features },
            attributes: { axis: ['profile'], series: 'zone' },
            transform: { preset: 'reduce-series', options: { reducer: 'sum' } },
            scales: { x: { domain: times } },
            ticks: { x: { label: (key) => (+key.slice(11, 13) % 3 === 0 ? key.slice(11, 16) : '') } },
            style: {
                colorMap: {
                    type: 'categorical',
                    colors,
                    domainSpec: { type: ColorMapDomainStrategy.USER, params: pair.map((i) => zones[i]) },
                },
            },
            labels: { title: `${zones[index]} and ${zones[other]}`, axis: ['Local hour', 'Share of reports (%)'] },
            margins: { top: 40, left: 58, right: 22, bottom: 56 },
        });
        report(
            scores[index * n + other].toFixed(3),
            'cosine similarity',
            pair.map((i, j) => [zones[i], requests.get(zones[i])!.length + ' reports', colors[j]]),
            events.length.toLocaleString() + ' reports · ' + n + ' ZIP codes · 24 hourly bins',
        );
    };
});
