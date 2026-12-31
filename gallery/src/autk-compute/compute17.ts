import {
    ColorMapDomainStrategy, computeBoundingBox, ensureAutkIds, indexFeatures, isAutkId, reprojectBounds, type AutkId,
} from '@urban-toolkit/autk-core';
import { AutkMap, MapEvent } from '@urban-toolkit/autk-map';
import { AutkPlot, PlotEvent } from '@urban-toolkit/autk-plot';
import type { FeatureCollection, MultiPolygon, Polygon } from 'geojson';
import { setExampleState } from '../example';
import { calibration, classifier, groupPickups, type Neighborhoods, type Prediction } from './calibration';
import { choice, data, host, study } from './study';

const colors = ['#153d97', '#298ac2', '#f5f3e9', '#f29538', '#b3380e'] as const;
const element = (id: string) => document.getElementById(id)!;
const count = (value: number) => value.toLocaleString('en-US');
const percent = (value: number) => value.toFixed(1) + '%';

study(async signal => {
    const [csv, boundaries, boroughs, context] = await Promise.all([
        data('manhattan-taxi-trips.csv'), data('mnt_neighs.geojson'), data('nyc-boroughs.geojson'), data('taxi-context.geojson'),
    ]);
    signal.throwIfAborted();
    const { testing, baseline, predict } = classifier(csv, signal);
    const zones = JSON.parse(boundaries) as Neighborhoods;
    const byId = indexFeatures(zones);
    const groups = groupPickups(zones, testing.features);
    const area = document.querySelector<HTMLSelectElement>('#area')!;
    const range = document.querySelector<HTMLSelectElement>('#range')!;
    const options = [...groups.keys()].map(id => new Option(byId.get(id)!.properties.ntaname, String(id)));
    area.append(...options.sort((a, b) => a.text.localeCompare(b.text)));
    element('baseline').textContent = baseline.toFixed(5);
    element('scale').style.background = 'linear-gradient(to right, ' + colors.join(',') + ')';

    const canvas = document.querySelector('canvas')!;
    const crs = 'EPSG:32618';
    const sourceCrs = 'EPSG:4326';
    const map = new AutkMap(canvas, { crs, showUi: false, pickOn: 'both' });
    let plot: AutkPlot | undefined;
    signal.addEventListener('abort', () => { plot?.destroy(); map.destroy(); }, { once: true });
    await map.init();
    signal.throwIfAborted();
    map.loadCollection('surface', { type: 'surface', collection: JSON.parse(boroughs), sourceCrs });
    map.loadCollection('areas', { type: 'polygons', collection: zones, sourceCrs });
    map.updateRenderInfo('areas', {
        isClick: true, isHover: true, showBorders: true, color: { r: 244, g: 244, b: 242, alpha: 1 },
        strokeColor: { r: 179, g: 190, b: 195, alpha: 1 },
    });
    map.setSkipped('areas', [...byId.keys()].filter(id => !groups.has(id)));
    map.style.setHighlightColor('#d8d0f3');
    map.style.setHoverColor('#dce2f4');
    map.setTooltip('areas', id => {
        const zone = byId.get(id);
        return zone ? zone.properties.ntaname + ' · ' + count(groups.get(id)?.size ?? 0) + ' pickups' : null;
    });
    const background = ensureAutkIds(JSON.parse(context) as FeatureCollection<Polygon | MultiPolygon, { layer: string }>);
    for (const type of ['parks', 'water'] as const) {
        const features = background.features.filter(f => f.properties.layer === type);
        map.loadCollection(type, { collection: { ...background, features }, type, sourceCrs });
    }
    map.loadCollection('pickups', { collection: testing, type: 'points', sourceCrs });
    map.updateColorMap('pickups', { colorMap: {
        type: 'sequential', colors, domainSpec: { type: ColorMapDomainStrategy.USER, params: [-1, 1] },
    } });
    map.updateRenderInfo('pickups', { isHover: false, isClick: false, isColorMap: true, opacity: 0.88 });

    let selected: AutkId | undefined;
    let active: Prediction | undefined;
    let autoFit = true;
    function fit() {
        const zone = selected === undefined ? undefined : byId.get(selected);
        const box = zone && computeBoundingBox(zone.geometry);
        const bounds = reprojectBounds(box ? [box.minLon, box.minLat, box.maxLon, box.maxLat] :
            [-74.023, 40.698, -73.923, 40.877], sourceCrs, crs);
        const units = Math.max((bounds[2] - bounds[0]) / canvas.clientWidth, (bounds[3] - bounds[1]) / canvas.clientHeight);
        map.updateRenderInfo('pickups', { pointSize: units * (zone ? 5 : 2.6) });
        map.fitBounds(bounds);
    }
    map.events.on(MapEvent.CAMERA, ({ source }) => { if (source === 'pointer') autoFit = false; });
    const resize = new ResizeObserver(() => { if (autoFit) fit(); });
    resize.observe(canvas);
    signal.addEventListener('abort', () => resize.disconnect(), { once: true });
    element('reset').addEventListener('click', () => { autoFit = true; fit(); }, { signal });
    fit();

    const margins = { top: 18, right: 24, bottom: 52, left: 54 };
    const reference = document.querySelector<SVGSVGElement>('#reference')!;
    Object.assign(reference.style, {
        left: margins.left + 'px', top: margins.top + 'px',
        width: 'calc(100% - ' + (margins.left + margins.right) + 'px)',
        height: 'calc(100% - ' + (margins.top + margins.bottom) + 'px)',
    });

    function render({ collection, brier }: Prediction) {
        const ids = selected === undefined ? undefined : groups.get(selected);
        const rides = ids ? collection.features.filter(f => ids.has(f.autkId)) : collection.features;
        const bins = calibration(rides);
        const marks = indexFeatures(bins);
        element('score').textContent = brier.toFixed(5);
        element('scope').textContent = ids ? 'Neighborhood vs. Manhattan' : 'Manhattan';
        const city = document.querySelector<SVGPolylineElement>('#city')!;
        city.setAttribute('points', ids ? calibration(collection.features).features.map(({ properties: p }) =>
            p.predicted + ',' + (100 - p.observed)).join(' ') : '');
        range.replaceChildren(new Option('All ranges', ''), ...bins.features.map(f =>
            new Option(f.properties.range, String(f.autkId))));
        plot?.destroy();
        plot = new AutkPlot(host(), {
            type: 'bubble', collection: bins, width: 'auto', height: 338, margins,
            attributes: { axis: ['predicted', 'observed', 'count'], color: 'predicted' },
            labels: { title: ' ', axis: ['Mean prediction (%)', 'Long rides (%)', 'Rides'] },
            scales: { x: { domain: [-6, 106] }, y: { domain: [-6, 106] } },
            style: { colorMap: { type: 'sequential', colors: ['#167b89', '#167b89'] } },
            events: [PlotEvent.CLICK, PlotEvent.HOVER],
        });
        const summary = {
            count: rides.length,
            predicted: 100 * rides.reduce((sum, f) => sum + f.properties.probability, 0) / rides.length,
            observed: 100 * rides.reduce((sum, f) => sum + f.properties.actual, 0) / rides.length,
        };
        let chosen: AutkId | undefined;
        function describe(id?: AutkId) {
            const p = id === undefined ? summary : marks.get(id)!.properties;
            element('size').textContent = count(p.count);
            element('predicted').textContent = percent(p.predicted);
            element('observed').textContent = percent(p.observed);
        }
        function inspect(id?: AutkId) {
            if (!active) return;
            chosen = id;
            range.value = id === undefined ? '' : String(id);
            plot!.setSelection(id === undefined ? [] : [id]);
            const visible = id === undefined ? ids : new Set(marks.get(id)!.properties.sourceAutkIds);
            map.setSkipped('pickups', visible ? testing.features.filter(f => !visible.has(f.autkId)).map(f => f.autkId) : []);
            setExampleState('ready', count(visible?.size ?? rides.length) + ' pickups');
            describe(id);
            map.draw();
        }
        plot.events.on(PlotEvent.CLICK, ({ datum }) => {
            const id = datum?.autkIds?.[0];
            inspect(chosen === id ? undefined : id);
        });
        plot.events.on(PlotEvent.HOVER, ({ selection }) => {
            if (chosen === undefined) describe(selection[0]);
        });
        range.onchange = () => {
            const id = Number(range.value);
            inspect(range.value && isAutkId(id) ? id : undefined);
        };
        inspect();
    }

    function select(id?: AutkId) {
        if (!active) return;
        selected = id;
        area.value = id === undefined ? '' : String(id);
        map.setSelection('areas', id === undefined ? [] : [id]);
        autoFit = true;
        fit();
        render(active);
    }
    area.addEventListener('change', () => {
        const id = Number(area.value);
        select(area.value && isAutkId(id) ? id : undefined);
    }, { signal });
    map.events.on(MapEvent.CLICK, ({ kind, layerId, hit }) => {
        if (kind !== 'feature') return;
        if (layerId === 'areas') select(hit == null || hit === selected ? undefined : hit);
    });
    signal.addEventListener('abort', () => { range.onchange = null; }, { once: true });
    return async () => {
        area.disabled = range.disabled = true;
        active = undefined;
        active = await predict(choice('model') === 'Logistic', choice('predictors') !== 'Distance');
        signal.throwIfAborted();
        map.updateThematic('pickups', { collection: active.collection, property: 'properties.error' });
        render(active);
        area.disabled = range.disabled = false;
    };
});
