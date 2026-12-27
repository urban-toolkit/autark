import { csvParse } from 'd3-dsv';
import type { FeatureCollection, MultiPolygon, Polygon } from 'geojson';
import { ColorMapDomainStrategy, crsToLonLat, ensureAutkIds, lonLatToCrs } from '@urban-toolkit/autk-core';
import { GpuWorkspace } from '@urban-toolkit/autk-compute';
import { AutkMap, MapEvent } from '@urban-toolkit/autk-map';
import { setExampleState } from '../example';
import { data, number, study } from './study';

const crs = 'EPSG:32618';
const west = 582000, south = 4505000, step = 100, width = 120, height = 210;
const limit = 0.12;
const ramp = ['#73d9bb', '#199d99', '#147991', '#24528b', '#302364'] as const;
const element = (id: string) => document.getElementById(id)!;

async function estimate(csv: string, signal: AbortSignal) {
    const trips = csvParse(csv);
    const points = new Float32Array(trips.length * 2);
    trips.forEach((trip, i) => {
        const [x, y] = lonLatToCrs(crs, +trip.pickup_lon, +trip.pickup_lat);
        points.set([x - west, y - south], 2 * i);
    });
    // Autark raster rows start at the southern edge. Sample each cell at its center.
    const grid = new Float32Array(width * height * 2);
    for (let i = 0; i < width * height; i++) {
        grid[2 * i] = (i % width + 0.5) * step;
        grid[2 * i + 1] = (Math.floor(i / width) + 0.5) * step;
    }
    return GpuWorkspace.run(async gpu => {
        const samples = await gpu.upload(points, 2);
        const queries = await gpu.upload(grid, 2);
        const fields = [];
        for (const bandwidth of [200, 500, 1000]) {
            const density = await gpu.kernelDensity(queries, samples, bandwidth);
            const values = Float32Array.from(await gpu.read(density), v => v * 1e6);
            const mass = values.reduce((sum, value) => sum + value, 0) * step ** 2 / 1e6;
            fields.push({ bandwidth, values, peak: Math.max(...values), mass });
        }
        return { fields, count: trips.length };
    }, signal);
}

study(async signal => {
    const [analysis, boundaries, context] = await Promise.all([
        data('manhattan-taxi-trips.csv').then(csv => estimate(csv, signal)),
        data('nyc-boroughs.geojson'), data('taxi-context.geojson'),
    ]);
    signal.throwIfAborted();
    const { fields, count } = analysis;
    const canvas = document.querySelector('canvas')!;
    const map = new AutkMap(canvas, { crs, showUi: false });
    signal.addEventListener('abort', () => map.destroy(), { once: true });
    await map.init();
    signal.throwIfAborted();
    map.style.setPredefinedStyle('light');
    const source = ensureAutkIds(JSON.parse(context) as FeatureCollection<Polygon | MultiPolygon, { layer: string }>);
    map.loadCollection('boroughs', { collection: JSON.parse(boundaries), type: 'polygons', sourceCrs: 'EPSG:4326' });
    map.updateRenderInfo('boroughs', {
        color: { r: 246, g: 244, b: 237, alpha: 1 }, showBorders: true,
        strokeColor: { r: 177, g: 186, b: 192, alpha: 1 },
    });
    for (const layer of ['parks', 'water']) {
        const features = source.features.filter(f => f.properties.layer === layer);
        map.loadCollection(layer, { collection: { ...source, features }, type: 'polygons', sourceCrs: 'EPSG:4326' });
        map.updateRenderInfo(layer, {
            color: layer === 'parks' ? { r: 190, g: 216, b: 170, alpha: 1 } : { r: 199, g: 223, b: 239, alpha: 1 },
            showBorders: false,
        });
    }

    const properties = { rasterResX: width, rasterResY: height, density: fields[0].values };
    const collection: FeatureCollection<null> = {
        type: 'FeatureCollection', bbox: [west, south, west + width * step, south + height * step],
        features: [{ type: 'Feature', geometry: null, properties }],
    };
    const raster = { collection, property: 'density' };
    map.loadCollection('density', { ...raster, type: 'raster' });
    map.updateColorMap('density', { colorMap: {
        type: 'sequential', colors: ramp, domainSpec: { type: ColorMapDomainStrategy.USER, params: [0, limit] },
    } });
    map.updateRenderInfo('density', { isColorMap: true });
    element('scale').style.background = 'linear-gradient(to right, ' + ramp.join(',') + ')';
    element('trips').textContent = count.toLocaleString('en-US');

    const marker = element('marker');
    const clear = document.querySelector<HTMLButtonElement>('#clear')!;
    const rows = fields.map(field => {
        const row = document.createElement('div');
        const label = document.createElement('span');
        label.textContent = field.bandwidth + ' m';
        const track = document.createElement('i');
        const bar = document.createElement('i');
        const value = document.createElement('b');
        track.append(bar);
        row.append(label, track, value);
        element('comparison').append(row);
        return { row, bar, value };
    });
    let pinned: number | undefined;
    function inspect(cell?: number, outside = false) {
        element('scope').textContent = outside ? 'Outside grid' : cell === undefined ? 'Peak by bandwidth' :
            pinned === undefined ? 'At cursor' : 'Pinned cell';
        clear.hidden = pinned === undefined;
        rows.forEach(({ bar, value }, i) => {
            const v = cell === undefined ? fields[i].peak : fields[i].values[cell];
            value.textContent = outside ? '—' : v.toFixed(4);
            bar.style.width = outside ? '0' : 100 * v / limit + '%';
        });
        marker.hidden = true;
        if (cell === undefined) return;
        const x = west + (cell % width + 0.5) * step;
        const y = south + (Math.floor(cell / width) + 0.5) * step;
        const point = map.lonLatToScreen(...crsToLonLat(crs, x, y));
        if (point) {
            marker.style.left = point[0] + 'px';
            marker.style.top = point[1] + 'px';
            marker.hidden = false;
        }
    }
    function locate(event: PointerEvent) {
        const box = canvas.getBoundingClientRect();
        const hit = map.screenToLonLat(event.clientX - box.left, event.clientY - box.top);
        if (!hit) return;
        const [x, y] = lonLatToCrs(crs, ...hit);
        const col = Math.floor((x - west) / step), row = Math.floor((y - south) / step);
        if (col >= 0 && col < width && row >= 0 && row < height) return row * width + col;
    }
    let start: PointerEvent | undefined;
    window.addEventListener('pointerdown', event => {
        start = event.target === canvas && event.isPrimary && event.button === 0 ? event : undefined;
    }, { capture: true, signal });
    window.addEventListener('pointermove', event => {
        if (start && Math.hypot(event.clientX - start.clientX, event.clientY - start.clientY) > 5) start = undefined;
        if (event.target === canvas && !event.buttons && pinned === undefined) {
            const cell = locate(event);
            inspect(cell, cell === undefined);
        }
    }, { capture: true, signal });
    window.addEventListener('pointerup', event => {
        if (start?.pointerId !== event.pointerId) return;
        start = undefined;
        if (event.target !== canvas) return;
        const cell = locate(event);
        pinned = pinned === cell ? undefined : cell;
        inspect(pinned);
    }, { capture: true, signal });
    canvas.addEventListener('pointerleave', () => inspect(pinned), { signal });
    clear.addEventListener('click', () => { pinned = undefined; inspect(); }, { signal });
    let autoFit = true;
    function reset() {
        autoFit = true;
        map.fitBounds([582000, 4505500, 590000, 4519200]);
    }
    map.events.on(MapEvent.CAMERA, ({ source }) => {
        if (source === 'pointer') autoFit = false;
        inspect(pinned);
    });
    const resize = new ResizeObserver(() => { if (autoFit) reset(); else inspect(pinned); });
    resize.observe(canvas);
    signal.addEventListener('abort', () => resize.disconnect(), { once: true });
    element('reset').addEventListener('click', reset, { signal });
    reset();

    return async () => {
        const bandwidth = number('bandwidth');
        const { values, peak, mass } = fields.find(field => field.bandwidth === bandwidth)!;
        properties.density = values;
        // Map normalizes opacity by the current peak. Keep the same curve across bandwidths.
        const gamma = 0.28;
        map.updateRaster('density', { ...raster, transferFunction: { gamma, opacityMax: (peak / limit) ** gamma } });
        map.draw();
        rows.forEach(({ row }, i) => row.classList.toggle('active', fields[i].bandwidth === bandwidth));
        element('peak').textContent = peak.toFixed(4);
        element('mass').textContent = (100 * mass).toFixed(1) + '%';
        inspect(pinned);
        setExampleState('ready', bandwidth + ' m bandwidth');
    };
});
