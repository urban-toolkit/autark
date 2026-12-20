import { FeatureIndex } from '@urban-toolkit/autk-core';
import { AutkComputeEngine } from '@urban-toolkit/autk-compute';
import { AutkPlot } from '@urban-toolkit/autk-plot';
import { csvParse } from 'd3-dsv';
import type { FeatureCollection } from 'geojson';
import { choice, number, host, data, report, study } from './study';

const clock = (hour: number) => String(hour % 24).padStart(2, '0') + ':00';

study(async (signal) => {
    const rows = csvParse(await data('taxi-gallery-trips.csv'));
    const trips: FeatureCollection<null> = {
        type: 'FeatureCollection',
        features: rows
            .filter((row) => row.pickup === '132' || row.pickup === '138')
            .map((row) => ({
                type: 'Feature',
                geometry: null,
                properties: {
                    airport: row.pickup === '132' ? 'JFK' : 'LaGuardia',
                    days: row.weekend === '1' ? 'Weekends' : 'Weekdays',
                    hour: +row.hour,
                    minutes: +row.seconds / 60,
                },
            })),
    };
    const windows: FeatureCollection<null> = {
        type: 'FeatureCollection',
        features: Array.from({ length: 24 }, (_, hour) => ({
            type: 'Feature',
            geometry: null,
            properties: { start: clock(hour) },
        })),
    };
    const engine = new AutkComputeEngine();
    let plot: AutkPlot | undefined;
    signal.addEventListener('abort', () => plot?.destroy());
    return async () => {
        const airport = choice('airport'),
            days = choice('days'),
            span = number('span');
        const hourly = Array.from({ length: 24 }, (): number[] => []);
        const tripIds = new FeatureIndex(trips);
        trips.features.forEach((f, i) => {
            const p = f.properties!;
            if (p.airport === airport && (days === 'All days' || days === p.days))
                hourly[p.hour].push(tripIds.idAt(i)!);
        });
        // API in focus
        // Each window has a session ID and an ordered list of trip IDs.
        // A trip can belong to several windows, including ones across midnight.
        const windowIds = new FeatureIndex(windows);
        const members = new Map<number, number[]>();
        for (let start = 0; start < 24; start++) {
            const ids = Array.from({ length: span }, (_, i) => hourly[(start + i) % 24]).flat();
            members.set(windowIds.idAt(start)!, ids);
        }
        const result = await engine.gpgpuPipeline({
            collection: windows,
            variableMapping: {},
            scope: {
                type: 'feature-set',
                set: { collection: trips, variableMapping: { duration: 'minutes' }, members },
            },
            wgslBody: `if (setSize == 0u) { return -1.0; }
                var total = 0.0;
                for (var i = 0u; i < setSize; i++) { total += durationAt(i); }
                return total / f32(setSize);`,
            resultField: 'meanMinutes',
        });
        // Display
        const observations = result.features
            .map((f, i) => ({
                start: f.properties!.start,
                mean: Number(f.properties!.compute.meanMinutes),
                n: members.get(windowIds.idAt(i)!)!.length,
                end: clock(i + span),
            }))
            .filter((row) => row.n > 0);
        const sorted = [...observations].sort((a, b) => b.mean - a.mean);
        const longest = sorted[0],
            shortest = sorted[sorted.length - 1];
        plot?.destroy();
        plot = new AutkPlot(host(), {
            type: 'barchart',
            width: 'auto',
            height: 410,
            collection: {
                type: 'FeatureCollection',
                features: observations.map((properties) => ({
                    type: 'Feature',
                    geometry: null,
                    properties,
                })),
            },
            attributes: { axis: ['start', 'mean'], color: 'mean' },
            style: { colorMap: { type: 'sequential', colors: ['#93c8ca', '#096277'] } },
            labels: {
                title: `${airport} · ${days} · ${span} h`,
                axis: ['Window start (local time)', 'Mean time (min)'],
            },
            scales: { x: { domain: hourly.map((_, i) => clock(i)) } },
            ticks: { x: { label: (key) => (Number(key.slice(0, 2)) % 3 === 0 ? key : '') } },
            margins: { top: 18, right: 15, left: 58, bottom: 58 },
        });
        report(
            longest.mean.toFixed(1) + ' min',
            'longest mean from ' + airport,
            [
                ['Starts', longest.start],
                ['Ends', longest.end],
                ['Trips in window', longest.n.toLocaleString()],
                ['Shortest mean', shortest.mean.toFixed(1) + ' min'],
                ['Starts', shortest.start],
                ['Trips in window', shortest.n.toLocaleString()],
            ],
            hourly.flat().length.toLocaleString() + ' distinct trips · Missing bars indicate empty windows',
        );
    };
});
