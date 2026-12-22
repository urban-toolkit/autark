import { AutkComputeEngine } from '@urban-toolkit/autk-compute';
import { csvParse } from 'd3-dsv';
import type { FeatureCollection, Point } from 'geojson';
import { choice, data, host, report, study } from './study';

const fields: Record<string, string> = {
    'All reports': 'reports',
    'People injured': 'number_of_persons_injured',
    'Pedestrians injured': 'number_of_pedestrians_injured',
    'Cyclists injured': 'number_of_cyclist_injured',
};
const boroughs = ['BRONX', 'BROOKLYN', 'MANHATTAN', 'QUEENS', 'STATEN ISLAND', 'Unknown'];
const clock = (hour: number) => String(hour).padStart(2, '0');

study(async () => {
    const rows = csvParse(await data('nyc-collisions-sample.csv'));
    const collection: FeatureCollection<Point> = {
        type: 'FeatureCollection',
        features: rows.map((row) => {
            const borough = row.borough || 'Unknown';
            const start = Math.floor(Number(row.crash_time.split(':')[0]) / 2) * 2;
            return {
                type: 'Feature',
                geometry: { type: 'Point', coordinates: [+row.longitude, +row.latitude] },
                properties: { ...row, reports: 1, period: borough + '-' + start },
            };
        }),
    };
    const engine = new AutkComputeEngine();
    let selected = '';
    return async () => {
        const metric = choice('metric');
        // API in focus
        const input = {
            collection,
            variableMapping: { value: fields[metric] },
            wgslBody: 'return value;',
            reduction: 'sum' as const,
            resultField: 'total',
        };
        const cells = await engine.gpgpuPipeline({ ...input, scope: { type: 'group', groupBy: 'period' } });
        const overall = await engine.gpgpuPipeline({ ...input, scope: { type: 'collection' } });
        // Display
        // Each group retains the session IDs of its contributing reports.
        const groups = new Map(cells.features.map((f) => [f.properties!.period, f.properties!]));
        const sum = overall.features[0].properties!.compute.total;
        const peak = Math.max(...cells.features.map((f) => f.properties!.compute.total));
        const grid = document.createElement('div');
        grid.className = 'grid';
        grid.append(document.createElement('span'));
        const hours = Array.from({ length: 12 }, (_, i) => i * 2);
        for (const hour of hours) {
            const tick = document.createElement('span');
            tick.textContent = clock(hour);
            grid.append(tick);
        }
        if (!selected) selected = cells.features.find((f) => f.properties!.compute.total === peak)!.properties!.period;
        for (const area of boroughs) {
            const title = document.createElement('b');
            title.textContent = area.toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase());
            grid.append(title);
            for (const hour of hours) {
                const key = area + '-' + hour;
                const item = groups.get(key);
                const value = item?.compute.total ?? 0;
                const button = document.createElement('button');
                const interval = clock(hour) + ':00–' + clock(hour + 2) + ':00';
                button.setAttribute('aria-label', title.textContent + ' ' + interval + ' · ' + value + ' ' + metric);
                button.textContent = String(value);
                const ratio = value / Math.max(1, peak);
                button.style.background = 'hsl(190 57% ' + (96 - 67 * ratio) + '%)';
                button.style.color = ratio > 0.65 ? '#fff' : '#123848';
                button.setAttribute('aria-pressed', 'false');
                const inspect = () => {
                    selected = key;
                    grid.querySelector('[aria-pressed=true]')?.setAttribute('aria-pressed', 'false');
                    button.setAttribute('aria-pressed', 'true');
                    report(
                        Number(sum).toLocaleString(),
                        metric.toLowerCase() + ' in the sample',
                        [
                            ['Borough', title.textContent!],
                            ['Time', interval],
                            ['Source reports', String(item?.sourceAutkIds.length ?? 0)],
                            [metric, String(value)],
                            ['Share of total', sum ? ((100 * value) / sum).toFixed(1) + '%' : '—'],
                        ],
                        'Two-hour bins · Darker cells have higher counts',
                    );
                };
                button.addEventListener('click', inspect);
                grid.append(button);
                if (key === selected) inspect();
            }
        }
        host().replaceChildren(grid);
    };
});
