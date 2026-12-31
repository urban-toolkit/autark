import { GpuWorkspace } from '@urban-toolkit/autk-compute';
import { ColorMapDomainStrategy, ensureAutkIds, indexFeatures, type AutkId } from '@urban-toolkit/autk-core';
import { AutkMap, MapEvent } from '@urban-toolkit/autk-map';
import { AutkPlot } from '@urban-toolkit/autk-plot';
import type { FeatureCollection, MultiPolygon } from 'geojson';
import { onExampleDispose, runExample, setExampleState } from '../example';

type Areas = FeatureCollection<MultiPolygon, { zip: string; center: [number, number] }>;
const ramp = ['#fff3c4', '#ffcb78', '#c8db86', '#62c6ab', '#19859a', '#182f64'] as const;
const colors = ['#284bb2', '#bd4922'] as const;
const times = Array.from({ length: 24 }, (_, h) => '2000-01-01T' + String(h).padStart(2, '0') + ':00:00Z');
const element = (id: string) => document.getElementById(id)!;

async function main() {
    const lifetime = new AbortController();
    const { signal } = lifetime;
    onExampleDispose(() => lifetime.abort());
    async function data(name: string) {
        const response = await fetch(import.meta.env.BASE_URL + 'data/' + name, { signal });
        if (!response.ok) throw new Error('Could not load ' + name);
        return response.json();
    }
    const [areas, hours]: [Areas, Record<string, number[]>] = await Promise.all([
        data('nyc-zctas.geojson'), data('parking-hours.json'),
    ]);
    const source = ensureAutkIds(areas);
    const context = source.features.filter(f => !hours[f.properties.zip]);
    const features = source.features.filter(f => hours[f.properties.zip]).map(f => {
        const bins = hours[f.properties.zip];
        const count = bins.reduce((a, b) => a + b);
        const norm = Math.hypot(...bins);
        return { ...f, properties: {
            ...f.properties, count, unit: bins.map(n => n / norm), similarity: 0,
            profile: times.map((timestamp, h) => ({ timestamp, value: 100 * bins[h] / count })),
        } };
    });
    const zones = { type: 'FeatureCollection' as const, features };
    const byId = indexFeatures(zones);
    const byZip = new Map(features.map(f => [f.properties.zip, f]));
    type Zone = typeof features[number];
    const input = document.querySelector<HTMLInputElement>('#zip')!;
    const canvas = document.querySelector('canvas')!;
    const map = new AutkMap(canvas, { crs: 'EPSG:3857', showUi: false, pickOn: 'both' });
    let plot: AutkPlot | undefined;
    onExampleDispose(() => { plot?.destroy(); map.destroy(); });
    await map.init();
    signal.throwIfAborted();
    map.loadCollection('context', { collection: { ...source, features: context }, type: 'polygons', sourceCrs: 'EPSG:4326' });
    map.loadCollection('zones', { collection: zones, type: 'polygons', sourceCrs: 'EPSG:4326' });
    for (const layer of ['context', 'zones']) {
        map.updateRenderInfo(layer, {
            color: { r: 211, g: 218, b: 225, alpha: 1 }, showBorders: true,
            strokeColor: { r: 255, g: 255, b: 255, alpha: 1 }, isClick: layer === 'zones', isHover: layer === 'zones',
        });
    }
    map.updateColorMap('zones', { colorMap: {
        type: 'sequential', colors: ramp, domainSpec: { type: ColorMapDomainStrategy.USER, params: [0, 1] },
    } });
    element('scale').style.background = 'linear-gradient(to right, ' + ramp.join(',') + ')';
    element('total').textContent = features.reduce((sum, f) => sum + f.properties.count, 0).toLocaleString('en-US');
    map.setTooltip('zones', id => {
        const p = byId.get(id)?.properties;
        return p ? p.zip + ' · ' + p.count + ' reports\nSimilarity ' + p.similarity.toFixed(3) : null;
    });

    let reference = byZip.get(input.value)!;
    let comparison: Zone | undefined;
    let autoFit = true;
    function position() {
        for (const [id, zone, color] of [['reference', reference, colors[0]], ['comparison', comparison, colors[1]]] as const) {
            const marker = element(id);
            const xy = zone && map.lonLatToScreen(...zone.properties.center);
            marker.hidden = !xy;
            if (!xy) continue;
            marker.style.background = color;
            marker.style.left = xy[0] + 'px';
            marker.style.top = xy[1] + 'px';
        }
    }
    function reset() { autoFit = true; map.fitBounds(); }
    map.events.on(MapEvent.CAMERA, ({ source }) => {
        if (source === 'pointer') autoFit = false;
        position();
    });
    const resize = new ResizeObserver(() => { if (autoFit) reset(); else position(); });
    resize.observe(canvas);
    onExampleDispose(() => resize.disconnect());
    element('reset').addEventListener('click', reset, { signal });
    reset();

    function compare(other: Zone) {
        comparison = other;
        const pair = [reference, other];
        position();
        for (const button of element('ranking').querySelectorAll('button')) {
            button.setAttribute('aria-pressed', String(button.value === other.properties.zip));
        }
        element('score').textContent = other.properties.similarity.toFixed(3);
        element('counts').textContent = pair.map(({ properties: p }) => p.zip + ' · ' + p.count + ' reports').join('  /  ');
        plot?.destroy();
        plot = new AutkPlot(element('chart'), {
            type: 'linechart', width: 'auto', height: 300,
            collection: { type: 'FeatureCollection', features: pair },
            attributes: { axis: ['profile'], series: 'zip' },
            transform: { preset: 'reduce-series', options: { reducer: 'sum' } },
            scales: { x: { domain: times } },
            ticks: { x: { label: key => +key.slice(11, 13) % 3 === 0 ? key.slice(11, 13) : '' }, y: { count: 5 } },
            style: { radius: 3, colorMap: {
                type: 'categorical', colors,
                domainSpec: { type: ColorMapDomainStrategy.USER, params: pair.map(f => f.properties.zip) },
            } },
            labels: { title: ' ', axis: ['Local hour', 'Share of reports (%)'] },
            margins: { top: 32, left: 48, right: 18, bottom: 50 },
        });
    }

    function rank(id: string, rows: Zone[]) {
        const buttons = rows.map(zone => {
            const button = document.createElement('button');
            const score = document.createElement('b');
            score.textContent = zone.properties.similarity.toFixed(3);
            button.value = zone.properties.zip;
            button.append(button.value, ' ', score);
            button.onclick = () => compare(zone);
            button.onpointerenter = () => map.setHover('zones', [zone.autkId]);
            button.onpointerleave = () => map.resetHover();
            return button;
        });
        element(id).replaceChildren(...buttons);
    }

    // A dot product of unit profiles measures shape independently of report volume.
    const cache = new Map<AutkId, Map<AutkId, number>>();
    let revision = 0;
    async function choose(zone: Zone, current: number) {
        const scores = cache.get(zone.autkId) ?? await GpuWorkspace.run(async gpu => {
            const fields = await gpu.uploadFields(zones, { unit: { type: 'vector', length: 24 } });
            const profiles = fields.unit.data;
            const reference = await gpu.upload(zone.properties.unit, 24);
            const similarities = await gpu.multiply(profiles, await gpu.transpose(reference));
            return gpu.readById(similarities);
        }, signal);
        if (signal.aborted || current !== revision) return;
        cache.set(zone.autkId, scores);
        reference = zone;
        input.value = reference.properties.zip;
        input.setCustomValidity('');
        for (const f of features) f.properties.similarity = Math.min(1, scores.get(f.autkId)!);
        const ranked = features.filter(f => f.autkId !== zone.autkId)
            .sort((a, b) => b.properties.similarity - a.properties.similarity);
        map.updateThematic('zones', { collection: zones, property: 'properties.similarity' });
        map.updateRenderInfo('zones', { isColorMap: true });
        map.draw();
        rank('most', ranked.slice(0, 4));
        rank('least', ranked.slice(-4).reverse());
        compare(ranked[0]);
        setExampleState('ready', features.length + ' ZIP codes');
    }
    function select(zone: Zone) {
        setExampleState('loading', 'Comparing…');
        const current = ++revision;
        void choose(zone, current).catch(error => {
            if (!signal.aborted && current === revision) setExampleState('error', String(error));
        });
    }
    await choose(reference, ++revision);
    signal.throwIfAborted();
    map.events.on(MapEvent.CLICK, ({ kind, layerId, hit }) => {
        if (kind !== 'feature') return;
        if (layerId !== 'zones') return;
        map.setSelection('zones', []);
        const zone = hit == null ? undefined : byId.get(hit);
        if (zone) select(zone);
    });
    input.addEventListener('input', () => input.setCustomValidity(''), { signal });
    element('lookup').addEventListener('submit', event => {
        event.preventDefault();
        const zone = byZip.get(input.value);
        if (zone) return select(zone);
        input.setCustomValidity('Choose a colored ZIP area with at least 50 reports.');
        input.reportValidity();
    }, { signal });
    input.disabled = document.querySelector<HTMLButtonElement>('#lookup button')!.disabled = false;
}

void runExample(main, true);
