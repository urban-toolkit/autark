import { ColorMapDomainStrategy, indexFeatures, isAutkId, reprojectBounds, type AutkId, type ColorMapConfig } from '@urban-toolkit/autk-core';
import { AutkMap, MapEvent } from '@urban-toolkit/autk-map';
import { AutkPlot, PlotEvent } from '@urban-toolkit/autk-plot';
import type { FeatureCollection, MultiPolygon, Polygon } from 'geojson';
import tripsUrl from '../../../usecases/public/data/taxivis/trips-2013-01-1pct.csv?url';
import zonesUrl from '../../../usecases/public/data/taxivis/neighborhoods.geojson?url';
import { clusterTrips, type Endpoint, type Population, type Profile } from './mobility';
import { onExampleDispose, runExample, setExampleState } from '../example';

const count = (n: number) => n.toLocaleString('en-US');
const percent = (fraction: number) => (100 * fraction).toFixed(1) + '%';
const clock = (hour: number) => String(hour).padStart(2, '0') + ':00';
const ramp = ['#fff3bc', '#91d6bc', '#25989e', '#185982', '#142950'] as const;
const minimum = 30;
const neighborhood = document.querySelector<HTMLSelectElement>('#area')!;
const hint = document.querySelector('#hint')!;
type Zones = FeatureCollection<Polygon | MultiPolygon, { id: number; name: string; share: number }>;

async function fetchAsset(url: string, signal: AbortSignal) {
    const response = await fetch(url, { signal });
    if (!response.ok) throw new Error('Could not load TaxiVis data.');
    return response;
}

function profilePlot(profiles: Profile[], colorMap: ColorMapConfig) {
    // Each line represents a global cluster, even when inspecting a single neighborhood.
    const collection = {
        type: 'FeatureCollection' as const,
        features: profiles.map(({ name, speed, minutes, circuity, hourly }) => ({
            type: 'Feature' as const, geometry: null,
            properties: { name, speed, minutes, circuity, sourceAutkIds: hourly.flat() },
        })),
    };
    return new AutkPlot(document.querySelector<HTMLElement>('#parallel')!, {
        type: 'parallel-coordinates', collection, width: 'auto', height: 192,
        attributes: { axis: ['speed', 'minutes', 'circuity'], color: 'name' },
        labels: { title: ' ', axis: ['Speed (km/h)', 'Time (min)', 'Circuity'] },
        scales: { dimensions: {
            speed: { domain: [10, 40] }, minutes: { domain: [0, 25] }, circuity: { domain: [1, 2] },
        } },
        style: { colorMap }, events: [],
        margins: { top: 32, right: 36, bottom: 16, left: 44 },
    });
}

function hourlyPlot(profiles: Profile[], population: Population, colorMap: ColorMapConfig, choose: (g: Profile) => void) {
    const collection = {
        type: 'FeatureCollection' as const,
        features: profiles.flatMap(profile => population.hours.flatMap((total, hour) => {
            if (!total) return [];
            const sourceAutkIds = population.members.get(profile)?.[hour] ?? [];
            return [{
                type: 'Feature' as const, geometry: null,
                properties: {
                    name: profile.name, hour, total, sourceAutkIds,
                    series: [{ timestamp: hour, value: sourceAutkIds.length / total }],
                },
            }];
        })),
    };
    const points = indexFeatures(collection);
    const plot = new AutkPlot(document.querySelector<HTMLElement>('#chart')!, {
        type: 'linechart', collection, width: 'auto', height: 230,
        attributes: { axis: ['series'], series: 'name' },
        transform: { preset: 'reduce-series', options: { reducer: 'sum' } },
        scales: { x: { domain: population.hours.map((_, i) => String(i)) } },
        ticks: { x: { label: key => +key % 3 === 0 ? clock(+key) : '' }, y: { count: 5, format: '.0%' } },
        labels: { title: ' ', axis: ['Pickup hour (NYC local time)', 'Trip share'],
            seriesPoint: ({ series, bucket, value }) => series + ' · ' + clock(+bucket) + ' · ' + percent(value) },
        margins: { top: 16, right: 18, bottom: 60, left: 54 },
        style: { radius: 3.5, colorMap }, events: [PlotEvent.CLICK, PlotEvent.HOVER],
    });
    const help = 'Select a profile to map it · Hover over a point for hourly counts';
    hint.textContent = help;
    plot.events.on(PlotEvent.HOVER, ({ selection }) => {
        const p = points.get(selection[0])?.properties;
        hint.textContent = p ? p.name + ' · ' + clock(p.hour) + ' · ' + count(p.sourceAutkIds.length) +
            ' of ' + count(p.total) + ' trips (' + percent(p.series[0].value) + ')' : help;
    });
    plot.events.on(PlotEvent.CLICK, ({ selection }) => {
        const name = points.get(selection[0])?.properties.name;
        const profile = profiles.find(g => g.name === name);
        plot.setSelection([]);
        if (profile) choose(profile);
    });
    return plot;
}

function tripsIn(population: Population, group: Profile) {
    return population.members.get(group)?.reduce((n, ids) => n + ids.length, 0) ?? 0;
}

async function main() {
    const lifetime = new AbortController();
    const { signal } = lifetime;
    onExampleDispose(() => lifetime.abort());
    const [csv, zones]: [string, Zones] = await Promise.all([
        fetchAsset(tripsUrl, signal).then(r => r.text()),
        fetchAsset(zonesUrl, signal).then(r => r.json()),
    ]);
    setExampleState('loading', 'Clustering trips…');
    const { profiles, city, areas } = await clusterTrips(csv, signal);
    const colorMap: ColorMapConfig = {
        type: 'categorical', colors: profiles.map(g => g.color),
        domainSpec: { type: ColorMapDomainStrategy.USER, params: profiles.map(g => g.name) },
    };
    const byId = indexFeatures(zones);
    const canvas = document.querySelector<HTMLCanvasElement>('#locations')!;
    const map = new AutkMap(canvas, { crs: 'EPSG:3857', showUi: false, pickOn: 'both' });
    onExampleDispose(() => map.destroy());
    await map.init();
    signal.throwIfAborted();
    for (const layer of ['context', 'areas']) {
        map.loadCollection(layer, { collection: zones, type: 'polygons', sourceCrs: 'EPSG:4326' });
        map.updateRenderInfo(layer, {
            showBorders: true, strokeColor: { r: 255, g: 255, b: 255, alpha: 1 },
            color: { r: 207, g: 214, b: 220, alpha: 1 },
        });
    }
    map.updateColorMap('areas', { colorMap: {
        type: 'sequential', colors: ramp, domainSpec: { type: ColorMapDomainStrategy.USER, params: [0, 1] },
    } });
    map.updateRenderInfo('areas', { isColorMap: true, isHover: true, isClick: true });
    map.style.setHighlightColor('#ff9450');
    document.querySelector<HTMLElement>('#ramp')!.style.background = 'linear-gradient(to right, ' + ramp.join(',') + ')';
    const bounds = reprojectBounds([-74.04, 40.611, -73.74, 40.85], 'EPSG:4326', 'EPSG:3857');
    let autoFit = true;
    function reset() { autoFit = true; map.fitBounds(bounds); }
    map.events.on(MapEvent.CAMERA, ({ source }) => { if (source === 'pointer') autoFit = false; });
    const resize = new ResizeObserver(() => { if (autoFit) reset(); });
    resize.observe(canvas);
    onExampleDispose(() => resize.disconnect());
    document.querySelector('#reset')!.addEventListener('click', reset, { signal });
    reset();

    const parallel = profilePlot(profiles, colorMap);
    let hourly: AutkPlot | undefined;
    onExampleDispose(() => { parallel.destroy(); hourly?.destroy(); });
    let active = profiles.find(g => g.name === 'Slow')!;
    let endpoint: Endpoint = 'pickup';
    let selected: AutkId | undefined;
    const buttons = profiles.map(profile => {
        const button = document.createElement('button');
        button.style.setProperty('--cluster', profile.color);
        const name = document.createElement('b');
        name.append(document.createElement('i'), profile.name);
        button.append(name, document.createElement('span'));
        button.addEventListener('click', () => choose(profile), { signal });
        return button;
    });
    document.querySelector('#profiles')!.replaceChildren(...buttons);

    function area(id: AutkId) {
        const zone = byId.get(id);
        return zone && areas[endpoint].get(zone.properties.id);
    }

    function choose(profile: Profile) {
        active = profile;
        buttons.forEach((button, i) => button.setAttribute('aria-pressed', String(profiles[i] === active)));
        document.querySelector('#map-title')!.textContent = active.name + ' trips';
        document.querySelector('#means')!.textContent = active.name + ' · ' + active.speed.toFixed(1) + ' km/h · ' +
            active.minutes.toFixed(1) + ' min · ' + active.circuity.toFixed(2) + '×';
        for (const [id, zone] of byId) {
            const local = area(id);
            zone.properties.share = local ? tripsIn(local, active) / local.count : 0;
        }
        map.updateThematic('areas', { collection: zones, property: 'properties.share' });
    }

    function inspect(id?: AutkId) {
        selected = id;
        neighborhood.value = id == null ? '' : String(id);
        map.setSelection('areas', id == null ? [] : [id]);
        const population = id == null ? city : area(id)!;
        document.querySelector('#scope')!.textContent = neighborhood.selectedOptions[0].text;
        document.querySelector('#size')!.textContent = count(population.count) + ' trips';
        buttons.forEach((button, i) => {
            const n = tripsIn(population, profiles[i]);
            button.querySelector('span')!.textContent = count(n) + ' · ' + percent(n / population.count);
        });
        hourly?.destroy();
        hourly = hourlyPlot(profiles, population, colorMap, choose);
    }

    map.setTooltip('areas', id => {
        const zone = byId.get(id), local = area(id);
        if (!zone || !local) return null;
        return zone.properties.name + ' · ' + percent(zone.properties.share) + '\n' +
            count(tripsIn(local, active)) + ' of ' + count(local.count) + ' ' + (endpoint === 'pickup' ? 'pickups' : 'drop-offs');
    });
    map.events.on(MapEvent.CLICK, ({ kind, layerId, hit }) => {
        if (kind !== 'feature') return;
        if (layerId === 'areas') inspect(hit == null || hit === selected ? undefined : hit);
    });
    neighborhood.addEventListener('change', () => {
        const id = Number(neighborhood.value);
        inspect(neighborhood.value && isAutkId(id) ? id : undefined);
    }, { signal });

    const endpoints = document.querySelectorAll<HTMLButtonElement>('.choice-group button');
    function show(next: Endpoint) {
        endpoint = next;
        endpoints.forEach(b => b.setAttribute('aria-pressed', String(b.id === endpoint)));
        const visible: HTMLOptionElement[] = [], hidden: AutkId[] = [];
        for (const [id, zone] of byId) {
            if ((area(id)?.count ?? 0) >= minimum) visible.push(new Option(zone.properties.name, String(id)));
            else hidden.push(id);
        }
        neighborhood.replaceChildren(new Option('All NYC', ''), ...visible.sort((a, b) => a.text.localeCompare(b.text)));
        map.setSkipped('areas', hidden);
        choose(active);
        inspect(selected != null && !hidden.includes(selected) ? selected : undefined);
    }
    for (const button of endpoints) {
        button.addEventListener('click', () => show(button.id === 'pickup' ? 'pickup' : 'dropoff'), { signal });
    }
    show('pickup');
    neighborhood.disabled = false;
    map.draw();
    setExampleState('ready', count(city.count) + ' trips');
}

void runExample(main, true);
