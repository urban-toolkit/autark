import { ColorMapDomainStrategy, computeGeometryCentroid, indexFeatures, isAutkId, reprojectBounds, type AutkId } from '@urban-toolkit/autk-core';
import { AutkMap, MapEvent } from '@urban-toolkit/autk-map';
import { AutkPlot, PlotEvent } from '@urban-toolkit/autk-plot';
import type { FeatureCollection, MultiPolygon, Polygon } from 'geojson';
import tripsUrl from '../../../usecases/public/data/taxivis/trips-2013-01-1pct.csv?url';
import zonesUrl from '../../../usecases/public/data/taxivis/neighborhoods.geojson?url';
import { onExampleDispose, runExample, setExampleState } from '../example';
import { compareFares } from './trips';

type Zones = FeatureCollection<Polygon | MultiPolygon, { id: number; name: string; bias: number }>;
const ramp = ['#184998', '#55a6c6', '#fff4ce', '#f39449', '#ad361e'] as const;
const money = (n: number) => '$' + n.toFixed(2);
const bias = (n: number) => Math.abs(n) < 0.005 ? '$0.00' : (n < 0 ? '−' : '+') + money(Math.abs(n));
const count = (n: number) => n.toLocaleString('en-US');

async function main() {
    const lifetime = new AbortController();
    onExampleDispose(() => lifetime.abort());
    const { signal } = lifetime;
    async function asset(url: string) {
        const response = await fetch(url, { signal });
        if (!response.ok) throw new Error('Could not load TaxiVis data.');
        return response;
    }
    const [csv, zones]: [string, Zones] = await Promise.all([
        asset(tripsUrl).then(r => r.text()), asset(zonesUrl).then(r => r.json()),
    ]);
    const { models, trainingCount, median } = await compareFares(csv, signal);
    const byId = indexFeatures(zones);
    const area = document.querySelector<HTMLSelectElement>('#area')!;
    const canvas = document.querySelector<HTMLCanvasElement>('#locations')!;
    const map = new AutkMap(canvas, { crs: 'EPSG:3857', showUi: false, pickOn: 'both' });
    onExampleDispose(() => map.destroy());
    await map.init();
    signal.throwIfAborted();

    let active = models[0];
    let selected: AutkId | undefined;
    const options: HTMLOptionElement[] = [], hidden: AutkId[] = [];
    for (const [id, zone] of byId) {
        if (active.areas.has(zone.properties.id)) options.push(new Option(zone.properties.name, String(id)));
        else hidden.push(id);
    }
    area.append(...options.sort((a, b) => a.text.localeCompare(b.text)));
    for (const layer of ['context', 'destinations']) {
        map.loadCollection(layer, { collection: zones, type: 'polygons', sourceCrs: 'EPSG:4326' });
        map.updateRenderInfo(layer, {
            showBorders: true, strokeColor: { r: 255, g: 255, b: 255, alpha: 1 },
            color: { r: 209, g: 216, b: 222, alpha: 1 },
        });
    }
    map.setSkipped('destinations', hidden);
    map.updateColorMap('destinations', { colorMap: {
        type: 'sequential', colors: ramp, domainSpec: { type: ColorMapDomainStrategy.USER, params: [-2, 2] },
    } });
    map.updateRenderInfo('destinations', { isColorMap: true, isHover: true, isClick: true });
    map.style.setHighlightColor('#8853ac');
    document.querySelector<HTMLElement>('#scale')!.style.background = 'linear-gradient(to right, ' + ramp.join(',') + ')';
    const bounds = reprojectBounds([-74.204, 40.61, -73.735, 40.86], 'EPSG:4326', 'EPSG:3857');
    const airports = zones.features.filter(f => ['EWR', 'JFK', 'LGA'].includes(f.properties.name)).map(zone => {
        const label = document.createElement('span');
        label.className = 'airport';
        label.textContent = zone.properties.name;
        canvas.parentElement!.append(label);
        const [lon, lat] = computeGeometryCentroid(zone.geometry)!;
        return () => {
            const point = map.lonLatToScreen(lon, lat);
            label.hidden = !point;
            if (point) {
                label.style.left = point[0] + 'px';
                label.style.top = point[1] + 'px';
            }
        };
    });
    function positionLabels() { for (const update of airports) update(); }
    map.events.on(MapEvent.CAMERA, positionLabels);
    let autoFit = true;
    function reset() { autoFit = true; map.fitBounds(bounds); }
    map.events.on(MapEvent.CAMERA, ({ source }) => { if (source === 'pointer') autoFit = false; });
    const resize = new ResizeObserver(() => { if (autoFit) reset(); positionLabels(); });
    resize.observe(canvas);
    onExampleDispose(() => resize.disconnect());
    document.querySelector('#reset')!.addEventListener('click', reset, { signal });
    reset();

    const buttons = models.map(model => {
        const button = document.createElement('button');
        const name = document.createElement('span');
        name.textContent = model.label;
        button.append(name, document.createElement('i'), document.createElement('b'));
        button.addEventListener('click', () => { if (model !== active) choose(model); }, { signal });
        return button;
    });
    document.querySelector('#models')!.replaceChildren(...buttons);
    const hint = document.querySelector('#hint')!;
    const margins = { top: 18, right: 24, bottom: 56, left: 56 };
    // Both axes use the same fixed domain. The diagonal represents equality, not a fitted trend.
    const parity = document.querySelector<SVGSVGElement>('#parity')!;
    Object.assign(parity.style, {
        left: margins.left + 'px', top: margins.top + 'px',
        width: 'calc(100% - ' + (margins.left + margins.right) + 'px)',
        height: 'calc(100% - ' + (margins.top + margins.bottom) + 'px)',
    });
    let plot: AutkPlot | undefined;
    onExampleDispose(() => plot?.destroy());
    function render() {
        const key = selected == null ? undefined : byId.get(selected)!.properties.id;
        const local = (model: typeof active) => key == null ? model.overall : model.areas.get(key)!;
        const { points, baseline, bias: mean } = local(active);
        document.querySelector('#scope')!.textContent = area.selectedOptions[0].text;
        document.querySelector('#size')!.textContent = count(points.length) + ' test rides';
        document.querySelector('#baseline')!.textContent = 'Training median (' + money(median) + ') · ' + money(baseline) + ' mean absolute error';
        const largest = Math.max(...models.map(model => local(model).mae));
        models.forEach((model, i) => {
            const error = local(model).mae;
            buttons[i].setAttribute('aria-pressed', String(model === active));
            buttons[i].querySelector('b')!.textContent = money(error);
            buttons[i].querySelector('i')!.style.width = 100 * error / largest + '%';
        });
        const summary = 'Mean bias ' + bias(mean) + ' · Hover for trip details';
        hint.textContent = summary;
        const collection = { type: 'FeatureCollection' as const, features: points };
        const rides = indexFeatures(collection);
        plot?.destroy();
        plot = new AutkPlot(document.querySelector<HTMLElement>('#chart')!, {
            type: 'scatterplot', collection, width: 'auto', height: 336, margins,
            attributes: { axis: ['fare', 'estimate'], color: 'direction' },
            labels: { title: ' ', axis: ['Recorded fare ($)', 'Predicted fare ($)'] },
            scales: { x: { domain: [0, 90] }, y: { domain: [0, 90] } },
            style: {
                radius: points.length > 5000 ? 1.9 : 3,
                colorMap: { type: 'categorical', colors: [ramp[0], ramp[4]],
                    domainSpec: { type: ColorMapDomainStrategy.USER, params: ['Under', 'Over'] } },
            },
            events: [PlotEvent.HOVER],
        });
        plot.events.on(PlotEvent.HOVER, ({ selection }) => {
            const ride = rides.get(selection[0])?.properties;
            hint.textContent = ride ? 'Fare ' + money(ride.fare) + ' · Model ' + money(ride.estimate) +
                ' · Error ' + bias(ride.estimate - ride.fare) : summary;
        });
    }
    function choose(model: typeof active) {
        active = model;
        document.querySelector('#map-title')!.textContent = 'Mean bias · ' + model.label;
        for (const [, zone] of byId) zone.properties.bias = active.areas.get(zone.properties.id)?.bias ?? 0;
        map.updateThematic('destinations', { collection: zones, property: 'properties.bias' });
        render();
    }
    function inspect(id?: AutkId) {
        selected = id;
        area.value = id == null ? '' : String(id);
        map.setSelection('destinations', id == null ? [] : [id]);
        render();
    }
    map.setTooltip('destinations', id => {
        const zone = byId.get(id);
        const score = zone && active.areas.get(zone.properties.id);
        if (!zone || !score) return null;
        return zone.properties.name + ' · ' + count(score.points.length) + ' rides\nMean bias ' +
            bias(score.bias) + ' · MAE ' + money(score.mae);
    });
    map.events.on(MapEvent.CLICK, ({ kind, layerId, hit }) => {
        if (kind !== 'feature') return;
        if (layerId === 'destinations') inspect(hit == null || hit === selected ? undefined : hit);
    });
    area.addEventListener('change', () => {
        const id = Number(area.value);
        inspect(area.value && isAutkId(id) ? id : undefined);
    }, { signal });
    choose(active);
    area.disabled = false;
    map.draw();
    positionLabels();
    setExampleState('ready', count(trainingCount) + ' training rides');
}

void runExample(main, true);
