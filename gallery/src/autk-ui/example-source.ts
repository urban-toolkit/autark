import camera from '../../../usecases/src/shared/camera-param.ts?raw';
import selection from './brush-state.ts?raw';
import statistics from './district-rows.ts?raw';
import layers from '../autk-map/neighborhood-layers.ts?raw';

const lessons = import.meta.glob<string>('./ui??.ts', { eager: true, query: '?raw', import: 'default' });
const lesson = (id: string) => lessons['./' + id.toLowerCase() + '.ts'];

export function uiExcerpt(id: string): string | undefined {
    const focus = lesson(id)?.split('// Example focus\n')[1]?.split('// End focus')[0].trimEnd();
    if (!focus) return;
    const indent = focus.length - focus.trimStart().length;
    return focus.split('\n').map(line => line.slice(indent)).join('\n');
}

const host = `const host = document.createElement('div');
host.className = 'autk-ui-root';
host.style.position = 'relative';
document.body.append(host);
function onExampleDispose(cleanup: () => void) {
    window.addEventListener('pagehide', event => { if (!event.persisted) cleanup(); });
}`;

const neighborhoods = `const collection: import('geojson').FeatureCollection =
    await fetch('/data/mnt_neighs_proj.geojson').then(r => r.json());
for (const { properties: p } of collection.features) {
    // NYC Planning, EPSG:2263. Convert US survey feet to kilometers.
    p!.area = p!.shape_area * (1.2 / 3937) ** 2;
    p!.perimeter = p!.shape_leng * (1.2 / 3937);
}`;

const canvas = `const canvas = document.createElement('canvas');
canvas.style.cssText = 'display:block;width:100%;height:360px;min-width:0';
const map = new AutkMap(canvas, { pickOn: 'both', showUi: false });
onExampleDispose(() => map.destroy());`;

const charts = `const scatter = document.createElement('div');
const histogram = document.createElement('div');
${canvas}
arrange(host, canvas, scatter, histogram);
await map.init();
map.loadCollection('neighborhoods', { collection });
map.fitBounds();
map.draw();
const points = new AutkPlot(scatter, {
    type: 'scatterplot', collection, width: 'auto', height: 260, preserveBrushOnResize: true,
    attributes: { axis: ['area', 'perimeter'] }, labels: { axis: ['Area (km²)', 'Perimeter (km)'] },
    events: [PlotEvent.BRUSH],
});
const bars = new AutkPlot(histogram, {
    type: 'barchart', collection, width: 'auto', height: 280,
    attributes: { axis: ['area', '@transform'] }, labels: { axis: ['Area (km²)', 'Neighborhoods'] },
    transform: { preset: 'binning-1d', options: { bins: 10 } },
});
points.events.on(PlotEvent.BRUSH, ({ selection }) => {
    bars.setSelection(selection);
    map.setSelection('neighborhoods', selection);
});
onExampleDispose(() => { points.destroy(); bars.destroy(); });`;

const scatterplot = `${canvas.replace('showUi: false', 'showUi: { menu: true }')}
const chart = document.createElement('div');
host.after(canvas, chart);
await map.init();
map.loadCollection('neighborhoods', { collection });
map.updateRenderInfo('neighborhoods', { isClick: true });
map.fitBounds();
map.draw();
const plot = new AutkPlot(chart, {
    type: 'scatterplot', collection, width: 'auto', height: 320, preserveBrushOnResize: true,
    attributes: { axis: ['area', 'perimeter'] }, labels: { axis: ['Area (km²)', 'Perimeter (km)'] },
    events: [PlotEvent.BRUSH],
});
onExampleDispose(() => plot.destroy());`;

const sample = `import { createCogTileSource } from '@urban-toolkit/autk-map';
const image = await createCogTileSource({ url: '/data/manhattan-sentinel.tif', attribution: ['Contains modified Copernicus Sentinel data 2024'] });
const values = await image.identify(-73.9665, 40.7812);
const sample = document.createElement('output');
for (const [i, band] of ['Blue', 'Green', 'Red', 'Near infrared'].entries()) {
    const item = document.createElement('span');
    item.textContent = band + ' ' + (values?.[i] ?? 'NoData') + ' DN ';
    sample.append(item);
}
const stage = document.createElement('div');
stage.style.cssText = 'position:relative;height:420px;overflow:hidden';
host.after(stage);
stage.append(sample);`;

const zones = `import { csvParse } from 'd3-dsv';
const routes = csvParse(await fetch('/data/taxi-gallery-trips.csv').then(r => r.text()));
const data = await fetch('/data/taxi-gallery-zones.geojson').then(r => r.json());
const zones: Zone[] = data.features.flatMap(({ properties: { id, name } }: { properties: Zone }) => {
    const count = routes.filter(r => [132, 138].includes(+r.pickup) && +r.dropoff === id).length;
    return count ? [{ id, name, count }] : [];
});
const output = document.createElement('output');
host.after(output);
picker(host, zones, id => {
    const zone = zones.find(item => item.id === id)!;
    output.value = zone.name + ' · ' + zone.count + ' airport trips';
});`;

const sql = `// Use the autarkDbAssets() Vite plugin from @urban-toolkit/autk-db/vite.
import { AutkDb } from '@urban-toolkit/autk-db';
import { duckdbBundles } from 'virtual:autark-db-assets';
async function start() {
    const db = new AutkDb();
    try {
        await db.init({ duckdbBundles });
        await db.loadCsv({ csvFileUrl: '/data/manhattan-taxi-trips.csv', outputTableName: 'trips' });
        return db;
    } catch (error) {
        await db.destroy();
        throw error;
    }
}`;

function example(id: string): string {
    switch (id) {
        case 'UI01': return `const state = share(host);
const output = document.createElement('output');
host.after(output);
function report() { output.value = location.pathname + '#' + state.params().toString(); }
report();
onExampleDispose(state.onChange(report));`;
        case 'UI02': return [neighborhoods, scatterplot, 'link(host, map, plot);'].join('\n');
        case 'UI03': return `${sql}
const db = await start();
onExampleDispose(() => void db.destroy());
const requests = latest(host);
const output = document.createElement('output');
host.after(output);
for (const hour of [8, 18]) {
    const button = ui.button({ label: hour + ':00', onClick: () => requests.query(
        () => db.rawQuery({ query: 'SELECT count(*) AS trips FROM trips WHERE hour = ' + hour,
            output: { type: 'RETURN_OBJECT' } }) as Promise<{ trips: number }[]>,
        rows => { output.value = hour + ':00 · ' + rows[0].trips + ' trips'; },
    ) });
    host.append(button.element);
    onExampleDispose(button.dispose);
}`;
        case 'UI04': return `${statistics}
const rows = districtRows(await fetch('/data/mnt_neighs_proj.geojson').then(r => r.json()));
host.style.height = '400px';
host.append(document.createElement('div'));
const show = pin(host, rows);
const choose = ui.button({ label: 'Central Park', onClick: () => show('MN64') });
host.before(choose.element);
onExampleDispose(choose.dispose);`;
        case 'UI05': case 'UI06': case 'UI17': case 'UI19': case 'UI22':
            return `import { AutkMap } from '@urban-toolkit/autk-map';
import { AutkPlot, PlotEvent } from '@urban-toolkit/autk-plot';
${neighborhoods}
${charts}`;
        case 'UI07': return `${sample}
const result = document.createElement('output');
host.before(result);
inspect(host, stage, sample, opacity => { result.value = 'Image opacity ' + Math.round(opacity * 100) + '%'; });`;
        case 'UI08': return [
            camera.replace("import type { AutkMap } from '@urban-toolkit/autk-map';", ''), selection,
            neighborhoods, scatterplot, 'link(host, map, plot, collection);',
        ].join('\n');
        case 'UI09': case 'UI14': case 'UI18': return (id === 'UI14' ? `host.innerHTML = '<input id="district-opacity"><output id="district-opacity-value"></output>' +
    '<input id="opacity"><output id="opacity-value"></output>';\n` : '') + `const output = document.createElement('output');
host.after(output);
controls(host, style => {
    output.value = 'Buildings ' + style.buildings + '% · Districts ' + (style.visible
        ? style.opacity + '% ' + style.color + (style.borders ? ' with borders' : '') : 'hidden');
});`;
        case 'UI10': return `const view = filters(host);
const output = document.createElement('output');
host.after(output);
function report() {
    const { endpoint, hours, regions } = view.value;
    output.value = endpoint + ' · ' + regions.join(', ') + ' · ' + hours.join('–') + ' h';
}
report();
onExampleDispose(view.onChange(report));`;
        case 'UI11': return `${statistics}
const rows = districtRows(await fetch('/data/mnt_neighs_proj.geojson').then(r => r.json()));
compare(host, rows, ids => console.log('Highlighted neighborhoods', ids));`;
        case 'UI12': case 'UI16': return zones;
        case 'UI13': return `${layers}
const stage = document.createElement('div');
stage.style.cssText = 'position:relative;height:260px';
host.after(stage);
await requests(host, stage, async (key, signal) => {
    const response = await fetch('/data/' + datasets[key].file, { signal });
    if (!response.ok) throw new Error('HTTP ' + response.status);
    return (await response.json()).features.length;
});`;
        case 'UI15': return sample + '\nbindInspector(host, stage, sample);';
        case 'UI20': return `import { ColorMapInterpolator } from '@urban-toolkit/autk-core';
${canvas}
host.style.height = '560px';
workspace(host, map, canvas);
await map.init();
const collection = await fetch('/data/berlin-ortsteile.geojson').then(r => r.json());
map.loadCollection('Area (km²)', { collection, sourceCrs: 'EPSG:4326', property: 'properties.area_km2' });
map.updateColorMap('Area (km²)', { colorMap: { interpolator: ColorMapInterpolator.SEQ_BLUES } });
map.updateRenderInfo('Area (km²)', { isColorMap: true });
map.fitBounds();
map.draw();`;
        case 'UI21': return `// Use autarkDbAssets() from @urban-toolkit/autk-db/vite.
import { AutkDb } from '@urban-toolkit/autk-db';
import { duckdbBundles } from 'virtual:autark-db-assets';
import { resolveBuildingParts } from '@urban-toolkit/autk-core';
const db = new AutkDb();
onExampleDispose(() => void db.destroy());
await db.init({ duckdbBundles });
await db.loadOsm({ pbfFileUrl: '/data/lower_mnt.osm.pbf',
    queryArea: { bbox: [-74.019, 40.700, -74.003, 40.714] }, autoLoadLayers: { layers: ['buildings'] } });
const buildings = await db.getLayer('table_osm_buildings');
for (const feature of buildings.features) {
    const parts = resolveBuildingParts(feature).filter(part => part.wall.status === 'valid');
    if (parts.length !== 1 || parts[0].wall.status !== 'valid') continue;
    const { topMeters, topTag } = parts[0].wall;
    onExampleDispose(proposal(host, 'Building ' + feature.id, topMeters, topTag === 'levels' || topTag === 'building:levels'));
    break;
}`;
        case 'UI23': return `${sql}
const result = document.createElement('output');
host.after(result);
const open = workspace(host, start, db => {
    result.value = 'Ready to query ' + db.getTablesMetadata().length + ' tables';
}, () => { result.value = ''; });
await open();`;
        case 'UI24': return `const view = studyAreas();
const midtown: [number, number][] = [
    [-73.994, 40.746], [-73.968, 40.746], [-73.968, 40.766], [-73.994, 40.766], [-73.994, 40.746],
];
const save = ui.button({ label: 'Save Midtown', onClick: () => view.set('area', midtown, { history: 'push' }) });
const output = document.createElement('output');
host.append(save.element, output);
function report() { output.value = view.value.area ? view.params().toString() : 'No saved area'; }
report();
onExampleDispose(view.onChange(report));
onExampleDispose(save.dispose);`;
        default: throw new Error('Unknown UI example ' + id);
    }
}

/** Reuse the live control and supply the smallest standalone inputs for it. */
export function uiExampleSource(id: string): string | undefined {
    const source = lesson(id);
    if (!source) return;
    const control = source.split('// Gallery')[0]
        .replace(/^import .*from '(?:\.\/|\.\.\/).*';\n/gm, '')
        .replace(/^import type \{ AutkDb \}.*\n/m, '')
        .replace(/^import \{ ColorMap \}.*\n/m, '')
        .replace(/^ *\/\/ (Example focus|End focus)\n/gm, '')
        .trim();
    return [control, host, example(id)].join('\n\n');
}
