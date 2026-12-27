import { AutkComputeEngine } from '@urban-toolkit/autk-compute';
import { ensureAutkIds, type AutkId } from '@urban-toolkit/autk-core';
import { AutkMap, MapEvent } from '@urban-toolkit/autk-map';
import { csvParse } from 'd3-dsv';
import type { FeatureCollection, Point } from 'geojson';
import { setExampleState } from '../example';
import { data, host, study } from './study';

const boroughs = ['Bronx', 'Brooklyn', 'Manhattan', 'Queens', 'Staten Island', 'Unknown'];
const hours = Array.from({ length: 12 }, (_, i) => i * 2);
const clock = (hour: number) => String(hour).padStart(2, '0');
const metrics = ['reports', 'people', 'pedestrians', 'cyclists'] as const;
type Metric = typeof metrics[number];
type Counts = Record<Metric, number>;

type Crash = Counts & { period: string };
type Group = { values: Counts; sourceAutkIds: AutkId[] };

async function aggregate() {
    const rows = csvParse(await data('nyc-collisions-sample.csv'));
    const source: FeatureCollection<Point | null, Crash> = {
        type: 'FeatureCollection',
        features: rows.map(row => {
            const borough = row.borough || 'UNKNOWN';
            const start = Math.floor(Number(row.crash_time.split(':')[0]) / 2) * 2;
            const x = Number(row.longitude), y = Number(row.latitude);
            const located = Number.isFinite(x) && Number.isFinite(y) && x !== 0 && y !== 0;
            return {
                type: 'Feature',
                geometry: located ? { type: 'Point', coordinates: [x, y] } : null,
                properties: {
                    ...row, period: borough + '-' + start, reports: 1,
                    people: Number(row.number_of_persons_injured),
                    pedestrians: Number(row.number_of_pedestrians_injured),
                    cyclists: Number(row.number_of_cyclist_injured),
                },
            };
        }),
    };
    // Assign IDs once so every mapped point keeps its original report ID.
    const collection = ensureAutkIds(source);
    const engine = new AutkComputeEngine();
    const input = {
        collection,
        variableMapping: { people: 'people', pedestrians: 'pedestrians', cyclists: 'cyclists' },
        wgslBody: 'return OutputArray(1.0, people, pedestrians, cyclists);',
        outputColumns: [...metrics],
        reduction: 'sum' as const,
    };
    const groups = await engine.gpgpuPipeline({ ...input, scope: { type: 'group', groupBy: 'period' } });
    const total = await engine.gpgpuPipeline({ ...input, scope: { type: 'collection' } });
    const byPeriod = new Map<string, Group>();
    for (const { properties } of groups.features) {
        const { period, compute, sourceAutkIds } = properties!;
        byPeriod.set(period, { values: compute, sourceAutkIds });
    }
    const points = {
        ...collection,
        features: collection.features.flatMap(f => f.geometry ? [{ ...f, geometry: f.geometry }] : []),
    };
    return { byPeriod, totals: total.features[0].properties!.compute as Counts, points };
}

study(async signal => {
    const [{ byPeriod, totals, points }, boundaries] = await Promise.all([aggregate(), data('nyc-boroughs.geojson')]);
    signal.throwIfAborted();
    const canvas = document.querySelector<HTMLCanvasElement>('#crashes')!;
    const map = new AutkMap(canvas, { crs: 'EPSG:3857', showUi: false, pickOn: 'both' });
    signal.addEventListener('abort', () => map.destroy(), { once: true });
    await map.init();
    signal.throwIfAborted();
    map.loadCollection('boroughs', { collection: JSON.parse(boundaries), sourceCrs: 'EPSG:4326', type: 'polygons' });
    map.updateRenderInfo('boroughs', {
        color: { r: 250, g: 250, b: 247, alpha: 1 },
        strokeColor: { r: 180, g: 193, b: 195, alpha: 1 }, showBorders: true,
    });
    map.loadCollection('crashes', { collection: points, sourceCrs: 'EPSG:4326', type: 'points' });
    map.updateRenderInfo('crashes', { isClick: true, pointSize: 440, opacity: 0.58, color: { r: 33, g: 113, b: 131, alpha: 1 } });
    map.style.setHighlightColor('#f47421');
    map.fitBounds();
    map.draw();
    const visible = new Set<AutkId>();
    const metric = document.querySelector<HTMLSelectElement>('#metric')!;
    const grid = document.createElement('div');
    grid.className = 'grid';
    const corner = document.createElement('span');
    corner.textContent = 'Borough';
    grid.append(corner);
    for (const hour of hours) {
        const tick = document.createElement('span');
        tick.textContent = clock(hour);
        grid.append(tick);
    }

    const cells = boroughs.flatMap(area => {
        const title = document.createElement('b');
        title.textContent = area;
        grid.append(title);
        return hours.map(hour => {
            const interval = clock(hour) + ':00–' + clock(hour + 2) + ':00';
            const group = byPeriod.get(area.toUpperCase() + '-' + hour);
            const values = group?.values ?? { reports: 0, people: 0, pedestrians: 0, cyclists: 0 };
            const ids = group?.sourceAutkIds ?? [];
            const button = document.createElement('button');
            button.setAttribute('aria-pressed', 'false');
            grid.append(button);
            const cell = { label: area + ' · ' + interval, values, ids, button };
            button.addEventListener('click', () => inspect(cell));
            return cell;
        });
    });
    host().replaceChildren(grid);
    let selected = cells.reduce((a, b) => a.values.reports > b.values.reports ? a : b);

    // A click toggles the map's selection. Use the actual hit to select its entire group.
    const byReport = new Map<AutkId, typeof selected>();
    for (const cell of cells) for (const id of cell.ids) byReport.set(id, cell);
    map.events.on(MapEvent.CLICK, ({ kind, layerId, hit }) => {
        if (kind !== 'feature') return;
        if (layerId !== 'crashes') return;
        const cell = hit == null ? undefined : byReport.get(hit);
        inspect(cell ?? selected);
    });

    const chart = host();
    function reveal() {
        const bounds = chart.getBoundingClientRect();
        const rect = selected.button.getBoundingClientRect();
        const left = corner.getBoundingClientRect().right + 3;
        if (rect.left < left) chart.scrollLeft += rect.left - left;
        else if (rect.right > bounds.right) chart.scrollLeft += rect.right - bounds.right + 12;
    }
    // Refit on layout changes until the reader chooses a different camera.
    let autoFit = true;
    map.events.on(MapEvent.CAMERA, ({ source }) => {
        if (source === 'pointer') autoFit = false;
    });
    const resize = new ResizeObserver(entries => {
        if (entries.some(entry => entry.target === canvas)) {
            if (autoFit) map.fitBounds();
            map.updateRenderInfo('crashes', { pointSize: canvas.clientWidth < 400 ? 580 : 440 });
        }
        reveal();
    });
    resize.observe(canvas);
    resize.observe(chart);
    signal.addEventListener('abort', () => resize.disconnect(), { once: true });

    function inspect(cell: typeof selected) {
        selected.button.setAttribute('aria-pressed', 'false');
        selected = cell;
        cell.button.setAttribute('aria-pressed', 'true');
        reveal();
        const ids = cell.ids.filter(id => visible.has(id));
        map.setSelection('crashes', ids);
        document.querySelector('#highlighted')!.textContent = ids.length + (ids.length === 1 ? ' report highlighted' : ' reports highlighted');
        document.querySelector('#period')!.textContent = cell.label;
        const active = metric.value as Metric;
        for (const key of metrics) {
            const row = document.querySelector('[data-metric="' + key + '"]')!;
            row.setAttribute('aria-current', String(active === key));
            row.querySelector('dd')!.textContent = String(cell.values[key]);
        }
        const share = 100 * cell.values[active] / totals[active];
        document.querySelector('#share')!.textContent = totals[active] ? share.toFixed(1) + '% of the sample total' : 'No recorded cases';
    }

    return async () => {
        const active = metric.value as Metric;
        const label = metric.selectedOptions[0].text;
        visible.clear();
        const skipped: AutkId[] = [];
        for (const point of points.features) {
            if (point.properties[active] > 0) visible.add(point.autkId);
            else skipped.push(point.autkId);
        }
        map.setSkipped('crashes', skipped);
        document.querySelector('#mapped')!.textContent = visible.size + ' mapped reports';
        const peak = Math.max(...cells.map(cell => cell.values[active]));
        document.querySelector('#matrix-title')!.textContent = label + ' by local time';
        document.querySelector('#peak')!.textContent = String(peak);
        document.querySelector('#results strong')!.textContent = totals[active].toLocaleString('en-US');
        document.querySelector('#results p')!.textContent = label.toLowerCase() + ' in the sample';
        for (const { button, values, label: period } of cells) {
            const value = values[active];
            button.setAttribute('aria-label', period + ' · ' + value + ' ' + label.toLowerCase());
            button.textContent = String(value);
            const lightness = 96 - 67 * value / Math.max(1, peak);
            button.style.setProperty('--fill', 'hsl(190 57% ' + lightness + '%)');
            // For this hue and saturation, black and white have equal contrast at 36.5% lightness.
            button.style.setProperty('--ink', lightness < 36.5 ? '#fff' : '#000');
        }
        inspect(selected);
        setExampleState('ready', 'Select a cell to highlight its reports on the map');
    };
});
