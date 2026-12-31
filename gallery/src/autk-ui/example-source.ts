import linked from '../autk-plot/linked-charts.ts?raw';
import camera from '../../../usecases/src/shared/camera-param.ts?raw';
import selection from './brush-state.ts?raw';
import statistics from './district-rows.ts?raw';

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

const scatterplot = `${canvas.replace('showUi: false', 'showUi: { menu: true }')}
const panel = ui.panel({ title: 'Area and perimeter', fitContent: true });
const chart = panel.body;
host.append(canvas, panel.element);
onExampleDispose(panel.dispose);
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
const output = document.createElement('output');
host.after(output);
inspect(host, () => values, band => {
    output.value = bands[band] + ' · ' + (values?.[band] ?? 'No data') + ' DN';
});`;

const zones = `import { csvParse } from 'd3-dsv';
const routes = csvParse(await fetch('/data/taxi-gallery-trips.csv').then(r => r.text()));
const data = await fetch('/data/taxi-gallery-zones.geojson').then(r => r.json());
const zones: Zone[] = data.features.flatMap(({ properties: { id, name } }: { properties: Zone }) => {
    const count = routes.filter(r => [132, 138].includes(+r.pickup) && +r.dropoff === id).length;
    return count ? [{ id, name, count }] : [];
});
const output = document.createElement('output');
host.style.height = '400px';
host.after(output);
const layout = ui.floatingLayout({ stage: document.createElement('div') });
host.append(layout.element);
onExampleDispose(layout.dispose);
const highlight = picker(layout.slots.topLeft, zones, id => {
    highlight(id);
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
        case 'UI02': return [
            camera.replace("import type { AutkMap } from '@urban-toolkit/autk-map';", ''), selection,
            neighborhoods, scatterplot, 'link(panel.header!, map, plot, collection);',
        ].join('\n');
        case 'UI03': case 'UI04':
            return [linked.replace("import { onExampleDispose } from '../example';", '').replace('import.meta.env.BASE_URL', "'/'"),
                `const canvas = document.createElement('canvas');
canvas.style.cssText = 'display:block;width:100%;height:100%;min-width:0';
const scatter = document.createElement('div');
const histogram = document.createElement('div');
const reading = document.createElement('output');
const panel = ui.panel({ title: 'Manhattan neighborhoods', fitContent: true, flush: true, footer: reading });
const viewport = document.createElement('div');
panel.body.append(viewport);
host.append(panel.element);
onExampleDispose(panel.dispose);
arrange(viewport, canvas, scatter, histogram, panel.header!);
await linkedCharts(canvas, scatter, histogram, reading, ${id === 'UI03'});`].join('\n');
        case 'UI05': return sample;
        case 'UI10': return `const output = document.createElement('output');
host.after(output);
controls(host, style => {
    output.value = 'Districts ' + (style.visible
        ? style.opacity + '% ' + style.color + (style.borders ? ' with borders' : '') : 'hidden')
        + ' · Buildings ' + style.buildings + '%';
});`;
        case 'UI06': return `${sql}
const db = await workspace(start);
if (db) {
    const requests = latest(host);
    const view = filters(host);
    const output = document.createElement('output');
    host.after(output);
    const boxes = {
        Midtown: [-73.994, 40.746, -73.968, 40.766],
        'Lower Manhattan': [-74.015, 40.703, -73.988, 40.728],
    };
    function report() {
        const { endpoint, hours, regions } = view.value;
        const ends = endpoint === 'either' ? ['pickup', 'dropoff'] : [endpoint];
        const areas = regions.flatMap(region => {
            const [west, south, east, north] = boxes[region];
            return ends.map(end => '(' + end + '_lon BETWEEN ' + west + ' AND ' + east +
                ' AND ' + end + '_lat BETWEEN ' + south + ' AND ' + north + ')');
        });
        const where = '(' + (areas.join(' OR ') || 'TRUE') + ') AND hour >= ' + hours[0] + ' AND hour < ' + hours[1];
        return requests.query(
            () => db!.rawQuery({ query: 'SELECT count(*) AS trips FROM trips WHERE ' + where,
                output: { type: 'RETURN_OBJECT' } }) as Promise<{ trips: number }[]>,
            rows => { output.value = Number(rows[0].trips).toLocaleString('en-US') + ' trips'; },
        );
    }
    onExampleDispose(view.onChange(() => { void report(); }));
    await report();
}`;
        case 'UI07': return `${statistics}
const rows = districtRows(await fetch('/data/mnt_neighs_proj.geojson').then(r => r.json()));
compare(host, rows, ids => console.log('Highlighted neighborhoods', ids));`;
        case 'UI08': return zones;
        case 'UI09': return `const stage = document.createElement('div');
stage.style.cssText = 'position:relative;height:260px';
host.after(stage);
await requests(host, stage, async signal => {
    const response = await fetch('/data/mnt_neighs_proj.geojson', { signal });
    if (!response.ok) throw new Error('HTTP ' + response.status);
    return (await response.json()).features.length;
});`;
        case 'UI11': return `import { ColorMapInterpolator } from '@urban-toolkit/autk-core';
const canvas = document.createElement('canvas');
canvas.style.cssText = 'display:block;width:100%;height:100%';
host.style.height = '500px';
const tools = document.createElement('div');
host.before(tools);
const map = workspace(host, canvas, tools);
onExampleDispose(() => map.destroy());
await map.init();
const collection = await fetch('/data/berlin-ortsteile.geojson').then(r => r.json());
map.loadCollection('Area (km²)', { collection, sourceCrs: 'EPSG:4326', property: 'properties.area_km2' });
map.updateColorMap('Area (km²)', { colorMap: { interpolator: ColorMapInterpolator.SEQ_BLUES } });
map.updateRenderInfo('Area (km²)', { isColorMap: true });
map.fitBounds();
map.draw();`;
        case 'UI12': return `// Use autarkDbAssets() from @urban-toolkit/autk-db/vite.
import { AutkDb } from '@urban-toolkit/autk-db';
import { duckdbBundles } from 'virtual:autark-db-assets';
import { resolveBuildingParts, computeGeometryCentroid, crsToLonLat } from '@urban-toolkit/autk-core';
import { AutkMap } from '@urban-toolkit/autk-map';
const db = new AutkDb();
onExampleDispose(() => void db.destroy());
await db.init({ duckdbBundles });
await db.loadOsm({ pbfFileUrl: '/data/lower_mnt.osm.pbf',
    queryArea: { bbox: [-74.019, 40.700, -74.003, 40.714] }, autoLoadLayers: { layers: ['buildings'] } });
const buildings = await db.getLayer('table_osm_buildings');
for (const feature of buildings.features) {
    if (!feature.properties?.name?.includes('Lower Manhattan Hospital')) continue;
    const parts = resolveBuildingParts(feature);
    const walls = parts.map(part => part.wall).filter(wall => wall.status === 'valid');
    if (!walls.length) continue;
    const { topMeters, topTag } = walls.reduce((a, b) => a.topMeters > b.topMeters ? a : b);
    const center = computeGeometryCentroid(feature.geometry);
    if (!center) continue;
    const canvas = document.createElement('canvas');
    canvas.style.cssText = 'width:100%;height:360px';
    host.before(canvas);
    const map = new AutkMap(canvas, { showUi: false });
    onExampleDispose(() => map.destroy());
    await map.init();
    map.loadCollection('Proposal', { type: 'buildings', collection: { type: 'FeatureCollection', features: [feature] } });
    const [longitude, latitude] = crsToLonLat(map.workspaceCrs, center[0], center[1]);
    map.setView({ center: { longitude, latitude }, pitch: 42, zoom: 17.5 });
    map.draw();
    onExampleDispose(proposal(host, feature.properties?.name || 'Building ' + feature.id, topMeters,
        topTag === 'levels' || topTag === 'building:levels', value => {
            map.updateRenderInfo('Proposal', { buildingHeightScale: (value ?? topMeters) / topMeters });
            map.draw();
        }));
    break;
}`;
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
