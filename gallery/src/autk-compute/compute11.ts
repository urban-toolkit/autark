import { AutkComputeEngine } from '@urban-toolkit/autk-compute';
import { ColorMapDomainStrategy, ensureAutkIds, indexFeatures, type AutkId } from '@urban-toolkit/autk-core';
import { AutkPlot, PlotEvent, type SelectionShares } from '@urban-toolkit/autk-plot';
import type { FeatureCollection } from 'geojson';
import { airports, destinations, hours, loadTaxiData } from '../autk-plot/reference-data';
import { onExampleDispose, runExample, setExampleState } from '../example';
import { airportMap } from './airport-map';

const select = (id: string) => document.querySelector<HTMLSelectElement>('#' + id)!;
const text = (id: string, value: string) => { document.querySelector('#' + id)!.textContent = value; };
const count = (n: number) => n.toLocaleString('en-US');
const minutes = (n: number) => n.toFixed(1) + ' min';
const minimum = 30;
const engine = new AutkComputeEngine();
const first = select('first'), second = select('second');
const airport = select('airport'), destination = select('destination');
type Trip = { origin: number; target: number; hour: number; weekend: boolean; minutes: number };

async function calculate(trips: FeatureCollection<null, Trip>, span: number) {
    const windows = ensureAutkIds({
        type: 'FeatureCollection' as const,
        features: hours.map((start, hour) => ({
            type: 'Feature' as const, geometry: null,
            properties: { hour, start, range: start + '–' + hours[(hour + span) % 24] },
        })),
    });
    const hourly = hours.map((): AutkId[] => []);
    for (const trip of ensureAutkIds(trips).features) hourly[trip.properties.hour].push(trip.autkId);
    const members = new Map<AutkId, AutkId[]>();
    for (const { autkId, properties: { hour } } of windows.features) {
        const ids = Array.from({ length: span }, (_, i) => hourly[(hour + i) % 24]).flat();
        members.set(autkId, ids);
    }
    const result = await engine.gpgpuPipeline({
        collection: windows, variableMapping: {},
        scope: { type: 'feature-set', set: { collection: trips, variableMapping: { duration: 'minutes' }, members } },
        wgslBody: `if (setSize == 0u) { return -1.0; }
            var total = 0.0;
            for (var i = 0u; i < setSize; i++) { total += durationAt(i); }
            return total / f32(setSize);`,
        resultField: 'meanMinutes',
    });
    return result.features.map(f => {
        const sourceAutkIds = members.get(f.autkId)!;
        const { hour, start, range, compute } = f.properties!;
        return { ...f, properties: {
            hour: Number(hour), start: String(start), range: String(range), sourceAutkIds,
            mean: Number(compute.meanMinutes), sample: sourceAutkIds.length < minimum ? 'Small' : 'Regular',
        } };
    });
}

type WindowRow = Awaited<ReturnType<typeof calculate>>[number];

function rank(id: string, label: string, row?: WindowRow) {
    const name = document.createElement('b');
    name.textContent = label;
    const info = document.createElement('span');
    const mean = document.createElement('strong');
    const p = row?.properties;
    info.textContent = p ? p.range + ' · ' + count(p.sourceAutkIds.length) + ' trips' : 'No qualifying window';
    mean.textContent = p ? minutes(p.mean) : '—';
    document.querySelector('#' + id)!.replaceChildren(name, info, mean);
}

function showWindows(rows: WindowRow[], trips: ReadonlyMap<AutkId, { properties: Trip }>) {
    const features = rows.filter(f => f.properties.sourceAutkIds.length);
    const ranked = features.filter(f => f.properties.sample === 'Regular').sort((a, b) => b.properties.mean - a.properties.mean);
    rank('longest', 'Longest', ranked[0]);
    rank('shortest', 'Shortest', ranked[ranked.length - 1]);
    const byHour = new Map(rows.map(f => [f.properties.hour, f]));
    const ceiling = Math.ceil(Math.max(1, ...features.map(f => f.properties.mean)) * 1.14 / 5) * 5;
    const collection = { type: 'FeatureCollection' as const, features };
    const byId = indexFeatures(collection);
    const plot = new AutkPlot(document.querySelector<HTMLElement>('#chart')!, {
        type: 'barchart', collection, width: 'auto', height: 285,
        attributes: { axis: ['start', 'mean'], color: 'sample' },
        style: { barPadding: 0.16, colorMap: {
            type: 'categorical', colors: ['#176e79', '#b8bec9'],
            domainSpec: { type: ColorMapDomainStrategy.USER, params: ['Regular', 'Small'] },
        } },
        labels: { title: ' ', axis: ['Window start (NYC local time)', 'Mean time (min)'] },
        scales: { x: { domain: hours }, y: { domain: [0, ceiling] } },
        ticks: { x: { label: key => Number(key.slice(0, 2)) % 3 === 0 ? key.slice(0, 2) : '' }, y: { count: 5 } },
        margins: { top: 29, right: 12, left: 47, bottom: 48 },
        events: [PlotEvent.CLICK, PlotEvent.HOVER],
    });
    for (const [field, initial] of [[first, '6'], [second, '7']] as const) {
        const previous = field.value || initial;
        field.replaceChildren(...rows.map(({ properties: p }) => new Option(p.range, String(p.hour))));
        field.value = previous;
    }
    let next = first;
    let reference = new Set<AutkId>();
    const help = () => 'Click a bar to set ' + (next === first ? 'A' : 'B') + ' · Hover for trip counts';
    function group(id: string, ids: AutkId[], total: number) {
        const block = document.querySelector('#' + id)!;
        block.querySelector('strong')!.textContent = count(ids.length);
        const sum = ids.reduce((s, key) => s + trips.get(key)!.properties.minutes, 0);
        block.querySelector('span')!.textContent = ids.length ? minutes(sum / ids.length) : '—';
        document.querySelector<HTMLElement>('#strip .' + id)!.style.width = 100 * ids.length / (total || 1) + '%';
    }
    function compare() {
        const a = byHour.get(+first.value)!.properties, b = byHour.get(+second.value)!.properties;
        reference = new Set(a.sourceAutkIds);
        const other = new Set(b.sourceAutkIds);
        const shared = b.sourceAutkIds.filter(id => reference.has(id));
        const total = reference.size + other.size - shared.length;
        group('only-a', a.sourceAutkIds.filter(id => !other.has(id)), total);
        group('shared', shared, total);
        group('only-b', b.sourceAutkIds.filter(id => !reference.has(id)), total);
        for (const [id, p] of [['first-info', a], ['second-info', b]] as const) {
            const n = p.sourceAutkIds.length;
            text(id, n ? count(n) + (n === 1 ? ' trip' : ' trips') + ' · ' + minutes(p.mean) : 'No trips');
        }

        // Bar height is the full-window mean. The filled fraction counts trips that also belong to A.
        const shares: SelectionShares = {};
        const ids: AutkId[] = [];
        for (const { autkId, properties: { sourceAutkIds } } of features) {
            const selectedUnits = sourceAutkIds.filter(id => reference.has(id)).length;
            if (!selectedUnits) continue;
            ids.push(autkId);
            shares[autkId] = { feature: { selectedUnits, totalUnits: sourceAutkIds.length } };
        }
        plot.setSelection(ids, shares);
        plot.setAnnotations([
            { id: 'a', type: 'band', x: [a.start, a.start], label: 'A', color: '#166297' },
            { id: 'b', type: 'band', x: [b.start, b.start], label: 'B', color: '#784596' },
        ]);
        text('hint', help());
    }
    let a = first.value, b = second.value;
    function choose(field: HTMLSelectElement, value: string) {
        // Swap the windows when the chosen hour already belongs to the other one.
        if (field === first) [a, b] = [value, value === b ? a : b];
        else [a, b] = [value === a ? b : a, value];
        first.value = a;
        second.value = b;
        next = field === first ? second : first;
        compare();
    }
    first.onchange = () => choose(first, first.value);
    second.onchange = () => choose(second, second.value);
    plot.events.on(PlotEvent.CLICK, ({ datum }) => {
        const id = datum?.autkIds?.[0];
        const row = id == null ? undefined : byId.get(id);
        if (row) choose(next, String(row.properties.hour));
        else compare();
    });
    plot.events.on(PlotEvent.HOVER, ({ selection }) => {
        const p = byId.get(selection[0])?.properties;
        if (!p) return text('hint', help());
        const n = p.sourceAutkIds.length;
        const shared = p.sourceAutkIds.filter(id => reference.has(id)).length;
        text('hint', p.range + ' · ' + minutes(p.mean) + ' · ' + count(n) + (n === 1 ? ' trip' : ' trips') +
            ' · ' + count(shared) + ' in A');
    });
    compare();
    return plot;
}

async function main() {
    const lifetime = new AbortController();
    const { signal } = lifetime;
    let plot: AutkPlot | undefined;
    let revision = 0;
    onExampleDispose(() => {
        lifetime.abort();
        first.onchange = second.onchange = null;
        plot?.destroy();
    });
    const { routes, zones, zoneData } = await loadTaxiData();
    signal.throwIfAborted();
    const trips = ensureAutkIds({
        type: 'FeatureCollection' as const,
        features: airports.flatMap(origin => destinations.flatMap(target =>
            (routes.get(origin + ':' + target) ?? []).map(({ hour, weekend, minutes }) => ({
                type: 'Feature' as const, geometry: null, properties: { origin, target, hour, weekend, minutes },
            })))),
    });
    const byId = indexFeatures(trips);
    for (const key of destinations) destination.add(new Option(zones.get(key)!.name, String(key)));
    const controls = document.querySelectorAll<HTMLSelectElement>('.controls select');
    const route = await airportMap(zoneData, key => {
        if (airport.disabled) return;
        if (airports.includes(key)) airport.value = String(key);
        else destination.value = +destination.value === key ? '' : String(key);
        void refresh();
    }, signal);
    async function refresh(initial = false) {
        const version = ++revision;
        const origin = +airport.value, target = +destination.value, days = select('days').value;
        const features = trips.features.filter(({ properties: p }) =>
            p.origin === origin && (!target || p.target === target) && (days === 'All days' || p.weekend === (days === 'Weekends')));
        const span = +select('span').value;
        first.disabled = second.disabled = true;
        setExampleState('loading', 'Computing…');
        try {
            const rows = await calculate({ ...trips, features }, span);
            if (signal.aborted || version !== revision) return;
            route(origin, target);
            plot?.destroy();
            plot = showWindows(rows, byId);
            first.disabled = second.disabled = false;
            setExampleState('ready', count(features.length) + ' distinct trips');
        } catch (error) {
            if (signal.aborted || version !== revision) return;
            if (initial) throw error;
            setExampleState('error', String(error));
        }
    }
    await refresh(true);
    for (const control of controls) control.disabled = false;
    document.querySelector('.controls')!.addEventListener('change', () => void refresh(), { signal });
}

void runExample(main, true);
