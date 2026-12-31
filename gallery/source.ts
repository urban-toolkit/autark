import { weights, windowRenderCode } from './src/autk-compute/view-score';
import { berlinColoring } from './src/autk-map/berlin-colors';
import { exampleCode } from './code';
import { uiExampleSource } from './src/autk-ui/example-source';

/**
 * Minimal runnable programs shown under "Minimal runnable example".
 * Use a <canvas> for maps and the host IDs shown in the source for charts.
 */
export function exampleSource(id: string, state: Record<string, string>): string {
    const uiSource = uiExampleSource(id);
    if (uiSource !== undefined) return uiSource;
    const provider = state['source-select'] || 'osmLight';
    const variant = state.variant;
    switch (id) {
        case 'MAP19': {
            const geometry = state.shape === 'circle' ? 'const center = lonLatToCrs(crs, -9.197, 38.732);'
                : state.shape === 'polygon' ? `const points = [[-9.22, 38.72], [-9.2, 38.75], [-9.16, 38.74], [-9.17, 38.71], [-9.22, 38.72]]
  .map(([x, y]) => lonLatToCrs(crs, x, y));`
                : "const bounds = reprojectBounds([-9.215, 38.71, -9.135, 38.752], 'EPSG:4326', crs);";
            return `import { ColorMapDomainStrategy, ColorMapInterpolator, ${geometry.includes('lonLatToCrs') ? 'lonLatToCrs, ' : ''}reprojectBounds } from '@urban-toolkit/autk-core';
${DB_MAP.replace("const map = new AutkMap(document.querySelector('canvas')!);", `const crs = 'EPSG:32629';
await db.setWorkspace('lisbon', { crs, precisionGrid: 0.01 });
const map = new AutkMap(document.querySelector('canvas')!, { crs, showUi: false });`)}
await db.loadOsm({
  pbfFileUrl: '/data/lisbon-context.osm.pbf',
  queryArea: { bbox: [-9.240416615, 38.669583380, -9.039583283, 38.820416713] },
  autoLoadLayers: { layers: ['surface', 'parks', 'water', 'roads'] },
});
map.ui.setAttribution([{ text: '© OpenStreetMap contributors', url: 'https://www.openstreetmap.org/copyright' }]);
const context = db.getLayersMetadata();
for (const { name, type } of context) map.loadCollection(name, { type, collection: await db.getLayer(name) });
await db.loadGeoTiff({ geotiffFileUrl: '/data/lisbon-population-2020.tif',
  sourceCrs: 'EPSG:4326', outputTableName: 'population' });
await db.loadGeoTiff({ geotiffFileUrl: '/data/lisbon-corine-2018-rgb.tif',
  sourceCrs: 'EPSG:4326', outputTableName: 'land_cover', resampleMethod: 'nearest' });
map.loadCollection('population', { collection: await db.getRaster('population'), type: 'raster', property: 'band_1' });
map.updateColorMap('population', { colorMap: {
  interpolator: ColorMapInterpolator.SEQ_YL_OR_RD,
  domainSpec: { type: ColorMapDomainStrategy.PERCENTILE, params: [0, 98] },
} });
map.loadCollection('land_cover', {
  collection: await db.getRaster('land_cover'), type: 'raster', property: ['band_1', 'band_2', 'band_3'],
});
await db.destroy();
map.setLayerOrder([...context.map(layer => layer.name), 'population', 'land_cover']);
map.updateRenderInfo('population', { isColorMap: true, opacity: ${Number(state.opacity ?? 0.8)} });
map.updateRenderInfo('land_cover', { opacity: ${Number(state.opacity ?? 0.8)} });
${geometry}
${exampleCode(id, state)}
map.fitBounds(reprojectBounds([-9.22, 38.693, -9.104, 38.772], 'EPSG:4326', crs));
map.draw();
window.addEventListener('pagehide', () => map.destroy(), { once: true });`;
        }
        case 'MAP20': return `import { ColorMap, ColorMapDomainStrategy, ColorMapInterpolator, ensureAutkIds, isFeatureCollection, reprojectBounds } from '@urban-toolkit/autk-core';
import { AutkMap, createCogTileSource } from '@urban-toolkit/autk-map';
const map = new AutkMap(document.querySelector('canvas')!, { showUi: false });
await map.init();
async function read(file: string) {
  const data = await fetch('/data/' + file).then(r => r.json());
  if (!isFeatureCollection(data)) throw new Error('Invalid GeoJSON in ' + file);
  return data;
}
const sourceCrs = 'EPSG:4326';
map.loadCollection('land', { collection: await read('nyc-boroughs.geojson'), type: 'surface', sourceCrs });
const areas = ensureAutkIds(await read('taxi-context.geojson'));
for (const type of ['parks', 'water'] as const) {
  const features = areas.features.filter(f => f.properties?.layer === type);
  map.loadCollection(type, { collection: { ...areas, features }, type, sourceCrs });
}
map.loadCollection('streets', { collection: await read('mnt_roads.geojson'), type: 'polylines', sourceCrs });
map.updateRenderInfo('streets', { color: ColorMap.hexToRgb('#a4a9b2'), polylinesWidth: 14 });
const image = await fetch('/data/manhattan-sentinel.tif');
if (!image.ok) throw new Error('Could not load the Sentinel-2 image.');
const url = URL.createObjectURL(await image.blob());
window.addEventListener('pagehide', () => { map.destroy(); URL.revokeObjectURL(url); }, { once: true });
for (const [id, band, west, strokeColor] of [
  ['Red', 2, -73.985, '#075eae'], ['Near infrared', 3, -73.968, '#c94a00'],
] as const) {
  const source = await createCogTileSource({ url, bands: [band], attribution: [
    'Contains modified Copernicus Sentinel data 2024', 'NYC Planning',
    { text: '© OpenStreetMap contributors', url: 'https://www.openstreetmap.org/copyright' },
  ] });
  map.loadTiles(id, { source });
  map.updateColorMap(id, { colorMap: {
    interpolator: ColorMapInterpolator.SEQ_VIRIDIS,
    domainSpec: { type: ColorMapDomainStrategy.USER, params: [0, 5500] },
  } });
  map.updateRenderInfo(id, { opacity: ${Number(state.opacity ?? 0.8)} });
  const bounds = reprojectBounds([west, 40.774, west + 0.015, 40.79], sourceCrs, map.workspaceCrs);
  ${exampleCode(id, state)}
}
map.setLayerOrder(['land', 'parks', 'water', 'streets', 'Red', 'Near infrared']);
map.fitBounds(reprojectBounds([-73.99, 40.77, -73.948, 40.794], sourceCrs, map.workspaceCrs));
map.draw();`;
        case 'MAP21': return `import { reprojectBounds } from '@urban-toolkit/autk-core';
${DB_MAP}
await db.loadOsm({
  pbfFileUrl: '/data/lower_mnt.osm.pbf',
  queryArea: { bbox: [-74.019, 40.700, -74.003, 40.714] },
  autoLoadLayers: { layers: ['buildings'] },
});
map.loadCollection('buildings', { collection: await db.getLayer('table_osm_buildings'), type: 'buildings' });
await db.destroy();
const bounds = reprojectBounds([-74.015,40.705,-74.007,40.709], 'EPSG:4326', map.workspaceCrs);
${exampleCode(id, state)}
map.setView({ center: { longitude: -74.011, latitude: 40.707 }, pitch: 42, zoom: 15.7 });
map.draw();
window.addEventListener('pagehide', () => map.destroy(), { once: true });`;
        case 'MAP16': return `import { ColorMapDomainStrategy, ColorMapInterpolator } from '@urban-toolkit/autk-core';
import { AutkMap, createCogTileSource } from '@urban-toolkit/autk-map';

const map = new AutkMap(document.querySelector('canvas')!);
await map.init();
map.setView({ center: { longitude: -73.9665, latitude: 40.7812 }, zoom: 13.5 });
const land = await fetch('/data/nyc-boroughs.geojson').then(r => r.json());
map.loadCollection('land', { collection: land, type: 'surface', sourceCrs: 'EPSG:4326' });

// The server must support HTTP byte ranges. Output bands are B02, B03, B04 and B08.
const source = await createCogTileSource({
  url: '/data/manhattan-sentinel.tif', attribution: 'Contains modified Copernicus Sentinel data 2024',
});
const layer = 'Sentinel-2 · DN';
map.loadTiles(layer, { source });
map.setLayerOrder(['land', layer]);
map.updateColorMap(layer, { colorMap: {
  interpolator: ColorMapInterpolator.${state['tile-palette'] === 'magma' ? 'SEQ_MAGMA' : 'SEQ_VIRIDIS'},
  domainSpec: { type: ColorMapDomainStrategy.USER, params: [0, 5500] },
} });
map.updateRenderInfo(layer, { isColorMap: true });
${exampleCode(id, state)}
map.draw();
console.log(values); // Digital numbers at the initial center
window.addEventListener('pagehide', () => map.destroy(), { once: true });`;
        case 'MAP17': return `import { AutkMap, MapEvent, TILE_SOURCES } from '@urban-toolkit/autk-map';

const map = new AutkMap(document.querySelector('canvas')!, { pickOn: 'click' });
await map.init();
map.setView({ center: { latitude: -22.9, longitude: -43.1 }, zoom: 13 });
const source = TILE_SOURCES.esriWorldImagery;
${exampleCode(id, state)}
map.events.on(MapEvent.CLICK, event => {
  if (event.kind !== 'tile' || event.layerId !== 'image') return;
  console.log(event.selection.size, event.hit);
});
map.draw();
window.addEventListener('pagehide', () => map.destroy(), { once: true });`;
        case 'MAP18': return `import { ColorMap, ColorMapDomainStrategy, ColorMapInterpolator, ensureAutkIds, isFeatureCollection } from '@urban-toolkit/autk-core';
import { AutkMap, createCogTileSource, MapEvent } from '@urban-toolkit/autk-map';

const map = new AutkMap(document.querySelector('canvas')!, { pickOn: 'click' });
await map.init();
map.setView({ center: { longitude: -73.9665, latitude: 40.7812 }, zoom: 13.7 });
async function load(file: string) {
  const data = await fetch('/data/' + file).then(r => r.json());
  if (!isFeatureCollection(data)) throw new Error('Invalid GeoJSON in ' + file);
  return data;
}
const [land, areas, roads, image] = await Promise.all([
  load('nyc-boroughs.geojson'), load('taxi-context.geojson'), load('mnt_roads.geojson'),
  fetch('/data/manhattan-sentinel.tif'),
]);
const sourceCrs = 'EPSG:4326';
map.loadCollection('land', { type: 'surface', collection: land, sourceCrs });
const context = ensureAutkIds(areas);
for (const type of ['parks', 'water'] as const) {
  const features = context.features.filter(f => f.properties?.layer === type);
  map.loadCollection(type, { type, collection: { ...context, features }, sourceCrs });
}
map.loadCollection('streets', { type: 'polylines', collection: roads, sourceCrs });
map.updateRenderInfo('streets', { color: ColorMap.hexToRgb('#a4a9b2'), polylinesWidth: 14 });


if (!image.ok) throw new Error('Could not load the Sentinel-2 image.');
const url = URL.createObjectURL(await image.blob());
window.addEventListener('pagehide', () => {
  map.destroy();
  URL.revokeObjectURL(url);
}, { once: true });
const source = await createCogTileSource({ url, attribution: [
  'Contains modified Copernicus Sentinel data 2024', 'NYC Planning',
  { text: '© OpenStreetMap contributors', url: 'https://www.openstreetmap.org/copyright' },
] });
const layer = 'Sentinel-2';
map.loadTiles(layer, { source, pickZoom: 14, opacity: ${state.opacity || '0.85'} });
map.setLayerOrder(['land', 'parks', 'water', 'streets', layer]);
map.updateColorMap(layer, { colorMap: {
  interpolator: ColorMapInterpolator.SEQ_VIRIDIS,
  domainSpec: { type: ColorMapDomainStrategy.USER, params: [0, 5500] },
} });
map.updateRenderInfo(layer, { isColorMap: true, isClick: true, isHover: true });
// Output bands 2 and 3 are red and near infrared.
map.updateRasterBand(layer, { band: 2 });
${exampleCode(id, state)}
map.draw();`;
        case 'PLOT13': return `import { AutkPlot, PlotEvent } from '@urban-toolkit/autk-plot';
${neighborhoodSource(id)}

const label = document.body.appendChild(document.createElement('label'));
const brush = document.createElement('input');
brush.type = 'checkbox';
label.append(brush, ' Brush by touch');
const host = document.body.appendChild(document.createElement('div'));
const plot = new AutkPlot(host, {
  type: 'scatterplot', collection, width: 'auto', height: 320,
  attributes: { axis: ['areaKm2', 'perimeterKm'] },
  labels: { axis: ['Area (km²)', 'Perimeter (km)'] },
  scales: { x: { domain: [0, 4] }, y: { domain: [0, 16] } },
  events: [PlotEvent.BRUSH], touchMode: 'scroll', preserveBrushOnResize: 'data',
});
brush.onchange = () => {
  ${exampleCode(id, state).replace(/\n/g, '\n  ')}
};
window.addEventListener('pagehide', () => plot.destroy(), { once: true });`;
        case 'MAP01': {
            const [layer, file, type, style] = variant === 'lines'
                ? ['neighborhood-boundaries', 'mnt_neigh_boundaries', ", type: 'polylines'", 'polylinesWidth: 120']
                : variant === 'points'
                    ? ['neighborhood-centers', 'mnt_neigh_centers', ", type: 'points'", 'pointSize: 160']
                    : ['neighborhoods', 'mnt_neighs_proj', '', ''];
            return `import { AutkMap } from '@urban-toolkit/autk-map';

const map = new AutkMap(document.querySelector('canvas')!);
await map.init();

const collection = await fetch('/data/${file}.geojson').then(response => response.json());
map.loadCollection('${layer}', { collection${type} });${style ? `\nmap.updateRenderInfo('${layer}', { ${style} });` : ''}
map.fitBounds();
map.draw();`;
        }
        case 'MAP02': return `import { AutkMap } from '@urban-toolkit/autk-map';

const map = new AutkMap(document.querySelector('canvas')!, { crs: '${state.crs || 'EPSG:3395'}' });
await map.init();
map.setView({ center: { latitude: 41.855, longitude: -87.665 }, zoom: 11 });

// The source is longitude/latitude; the map projects it into the workspace CRS.
const collection = await fetch('/data/chi-community-areas.geojson').then(response => response.json());
map.loadCollection('community-areas', { collection, sourceCrs: 'EPSG:4326' });
map.draw();`;
        case 'DB01': {
            const { workspace, table, file, input } = D03_CITIES[state.workspace || 'paris'] ?? D03_CITIES.paris!;
            const load = input === 'url'
                ? `await db.loadGeojson({ geojsonFileUrl: '/data/${file}', outputTableName: '${table}' });`
                : `const collection = await fetch('/data/${file}').then(response => response.json());\nawait db.loadGeojson({ geojsonObject: collection, outputTableName: '${table}' });`;
            return `import { AutkDb } from '@urban-toolkit/autk-db';
// In vite.config.ts, add autarkDbAssets() from '@urban-toolkit/autk-db/vite' to plugins.
import { duckdbBundles } from 'virtual:autark-db-assets';
import { AutkMap } from '@urban-toolkit/autk-map';

const db = new AutkDb();
await db.init({ duckdbBundles });

// One workspace per city; switching workspaces swaps the visible dataset.
await db.setWorkspace('${workspace}');
${load}

const map = new AutkMap(document.querySelector('canvas')!);
await map.init();
map.loadCollection('${table}', { collection: await db.getLayer('${table}') });
map.fitBounds();
map.draw();`;
        }
        case 'DB02': return `${DB_MAP}
// CSV + WKT: boroughs first, so they set the workspace extent.
await db.loadCsv({ csvFileUrl: '/data/london-boroughs.csv',
  outputTableName: 'boroughs', geometryColumns: { wktColumnName: 'wkt' } });
// JSON + WKT: the same geometry option.
await db.loadJson({ jsonFileUrl: '/data/london-tube-lines.json',
  outputTableName: 'tube_lines', geometryColumns: { wktColumnName: 'wkt' } });
// CSV + coordinates instead of WKT.
await db.loadCsv({ csvFileUrl: '/data/london-tube-entrances.csv',
  outputTableName: 'tube_entrances',
  geometryColumns: { latColumnName: 'lat', longColumnName: 'lon' } });

for (const { name, type } of db.getLayersMetadata()) {
  map.loadCollection(name, { collection: await db.getLayer(name), type });
}
map.fitBounds();
map.draw();`;
        case 'MAP03': return `import { ensureAutkIds, isFeatureCollection } from '@urban-toolkit/autk-core';
import { AutkMap } from '@urban-toolkit/autk-map';

const response = await fetch('/data/milton-2024-10-10.geojson');
const data = await response.json();
if (!isFeatureCollection(data)) throw new Error('Expected a GeoJSON FeatureCollection.');
const storm = ensureAutkIds(data);
const points = storm.features.filter(f => f.geometry.type === 'Point');
const lines = storm.features.filter(f => f.geometry.type === 'LineString');
const polygons = storm.features.filter(f => f.geometry.type === 'Polygon');

const map = new AutkMap(document.querySelector('canvas')!);
window.addEventListener('pagehide', () => map.destroy(), { once: true });
await map.init();
const sourceCrs = 'EPSG:4326';
map.loadCollection('areas', { collection: { ...storm, features: polygons }, type: 'polygons', sourceCrs });
map.loadCollection('track', { collection: { ...storm, features: lines }, type: 'polylines', sourceCrs });
map.loadCollection('position', { collection: { ...storm, features: points }, type: 'points', sourceCrs });
map.updateRenderInfo('track', { polylinesWidth: 32000, color: { r: 0, g: 100, b: 95, alpha: 1 } });
map.updateRenderInfo('position', { pointSize: 68000, color: { r: 30, g: 66, b: 189, alpha: 1 } });
map.fitBounds();
map.draw();`;
        case 'DB04': return `${DB_MAP}
await db.loadOsm({
  pbfFileUrl: '/data/monaco.osm.pbf',
  queryArea: ${variant === 'place' || variant === 'tags' ? "{ geocodeArea: 'Monaco', areas: ['Monaco'] }" : '{ bbox: [7.405, 43.720, 7.445, 43.7525] }'},${variant === 'tags' ? "\n  tagSets: [{ name: 'cafes', type: 'points', tags: [{ key: 'amenity', value: 'cafe' }] }]," : ''}
  autoLoadLayers: { layers: ${variant === 'tags' ? "['surface', 'parks', 'water', 'roads']" : "['surface', 'parks', 'water', 'roads', 'buildings']"} },
});

for (const { name, type } of db.getLayersMetadata()) {
  map.loadCollection(name, { collection: await db.getLayer(name), type });
}
map.fitBounds();
map.draw();`;
        case 'MAP04': return `import { getFeatures } from '@urban-toolkit/autk-core';
import { AutkDb } from '@urban-toolkit/autk-db';
import { AutkMap, MapEvent } from '@urban-toolkit/autk-map';
// Add autarkDbAssets() from '@urban-toolkit/autk-db/vite' to your Vite plugins.
import { duckdbBundles } from 'virtual:autark-db-assets';

const db = new AutkDb();
await db.init({ duckdbBundles });
await db.loadOsm({
  pbfFileUrl: '/data/lower_mnt.osm.pbf',
  queryArea: { bbox: [-74.019, 40.700, -74.003, 40.714] },
  autoLoadLayers: { layers: ['buildings'] },
});
const buildings = await db.getLayer('table_osm_buildings');
await db.destroy();

const map = new AutkMap(document.querySelector('canvas')!, { pickOn: 'click' });
window.addEventListener('pagehide', () => map.destroy(), { once: true });
await map.init();
map.loadCollection('buildings', { collection: buildings, type: 'buildings' });
map.updateRenderInfo('buildings', { isClick: true });
${exampleCode(id, state)}
map.fitBounds();
map.draw();`;
        case 'MAP05': return `import type { AutkId } from '@urban-toolkit/autk-core';
import { AutkDb } from '@urban-toolkit/autk-db';
import { AutkMap, MapEvent } from '@urban-toolkit/autk-map';
// Add autarkDbAssets() from '@urban-toolkit/autk-db/vite' to your Vite plugins.
import { duckdbBundles } from 'virtual:autark-db-assets';

const db = new AutkDb();
await db.init({ duckdbBundles });
await db.loadOsm({
  pbfFileUrl: '/data/boston-harbor.osm.pbf',
  queryArea: { bbox: [-71.090, 42.340, -71.035, 42.377] },
  autoLoadLayers: { layers: ['buildings'] },
});
const buildings = await db.getLayer('table_osm_buildings');
await db.destroy();

const map = new AutkMap(document.querySelector('canvas')!, { pickOn: 'click' });
window.addEventListener('pagehide', () => map.destroy(), { once: true });
await map.init();
map.loadCollection('buildings', { collection: buildings, type: 'buildings' });
map.updateRenderInfo('buildings', { isClick: true });
map.fitBounds();

// Click buildings to hide them. Click empty space to restore all.
const hidden = new Set<AutkId>();
map.events.on(MapEvent.CLICK, ({ kind, selection }) => {
    if (kind !== 'feature') return;
  if (selection.length === 0) hidden.clear();
  for (const id of selection) hidden.add(id);
  map.setSkipped('buildings', [...hidden]);
  map.setSelection('buildings', []);
});
map.draw();`;
        case 'MAP06': return `import { AutkMap } from '@urban-toolkit/autk-map';

const map = new AutkMap(document.querySelector('canvas')!);
await map.init();
const response = await fetch('/data/mnt_neighs_proj.geojson');
map.loadCollection('neighborhoods', { collection: await response.json() });
map.fitBounds();
map.draw();

// Zoom in 2× over two seconds.
const [x, y, height] = map.camera.getEye();
const lookAt = map.camera.getLookAt();
const start = performance.now();
function zoom(time: number) {
  const t = Math.min((time - start) / 2000, 1);
  const eye = [x, y, height * (1 - t / 2)];
  map.camera.resetCamera([0, 1, 0], lookAt, eye);
  if (t < 1) requestAnimationFrame(zoom);
}
requestAnimationFrame(zoom);
window.addEventListener('pagehide', () => map.destroy(), { once: true });`;
        case 'MAP07': {
            const { property, domain } = berlinColoring(variant);
            const categories = domain?.map(name => `'${name}'`) ?? [];
            let setup = '';
            if (property === 'bezirk') {
                const lines = [];
                for (let i = 0; i < categories.length; i += 4) lines.push(categories.slice(i, i + 4).join(', '));
                setup = `const categories = [\n  ${lines.join(',\n  ')}\n];\n`;
            } else if (property === 'size_class') {
                setup = `const categories = [${categories.join(', ')}];
const quarters = ortsteile.features.map(f => f.properties!);
const areas = quarters.map(q => q.area_km2).sort((a, b) => a - b);
for (const quarter of quarters) {
  const rank = areas.indexOf(quarter.area_km2);
  quarter.size_class = categories[Math.floor(rank * categories.length / areas.length)];
}
`;
            }
            return `import { ColorMapDomainStrategy, ColorMapInterpolator, isFeatureCollection } from '@urban-toolkit/autk-core';
import { AutkMap } from '@urban-toolkit/autk-map';

const response = await fetch('/data/berlin-ortsteile.geojson');
const ortsteile = await response.json();
if (!isFeatureCollection(ortsteile)) throw new Error('Expected a GeoJSON FeatureCollection.');
${setup}
const map = new AutkMap(document.querySelector('canvas')!);
window.addEventListener('pagehide', () => map.destroy(), { once: true });
await map.init();
map.loadCollection('ortsteile', { collection: ortsteile, sourceCrs: 'EPSG:4326' });
${exampleCode(id, state)}
map.updateRenderInfo('ortsteile', { isColorMap: true });
map.fitBounds();
map.draw();`;
        }
        case 'MAP08': return `import { AutkDb } from '@urban-toolkit/autk-db';
// In vite.config.ts, add autarkDbAssets() from '@urban-toolkit/autk-db/vite' to plugins.
import { duckdbBundles } from 'virtual:autark-db-assets';
import { AutkMap } from '@urban-toolkit/autk-map';

const db = new AutkDb();
await db.init({ duckdbBundles });
await db.loadOsm({
  pbfFileUrl: '/data/venice.osm.pbf',
  queryArea: { bbox: [12.300, 45.420, 12.360, 45.450] },
  autoLoadLayers: { layers: ['surface', 'parks', 'water', 'roads', 'buildings'] },
});

const map = new AutkMap(document.querySelector('canvas')!);
map.style.setPredefinedStyle('${variant || 'google'}');
await map.init();
for (const { name, type } of db.getLayersMetadata()) {
  map.loadCollection(name, { collection: await db.getLayer(name), type });
}
map.fitBounds();
map.draw();`;
        case 'MAP09': return `${DB_MAP}
await db.loadOsm({
  pbfFileUrl: '/data/salzburg.osm.pbf',
  queryArea: { bbox: [13.030, 47.790, 13.065, 47.815] },
  autoLoadLayers: { layers: ['surface', 'parks', 'water', 'roads', 'buildings'] },
});
for (const { name, type } of db.getLayersMetadata()) {
  map.loadCollection(name, { collection: await db.getLayer(name), type });
}
const districts = await fetch('/data/salzburg-districts.geojson').then(response => response.json());
map.loadCollection('salzburg-districts', { collection: districts, sourceCrs: 'EPSG:4326' });

map.updateRenderInfo('table_osm_buildings', { opacity: ${state.opacity || '0.75'} });
map.updateRenderInfo('salzburg-districts', {
  opacity: ${state['district-opacity'] || '0.30'},
  showBorders: ${state['show-borders'] !== 'false'},
});
map.fitBounds();
map.draw();`;
        case 'MAP10': return `${TILES}
map.setView({ center: { latitude: -22.9, longitude: -43.1 }, zoom: 13 });
map.loadTiles('imagery', { source: TILE_SOURCES.${provider} });
map.draw();`;
        case 'MAP11':
        case 'MAP13':
        case 'MAP14':
        case 'MAP15': {
            const imports = ['AutkMap'];
            if (id === 'MAP11' || id === 'MAP13') imports.push('TILE_SOURCES');
            if (id === 'MAP13' || id === 'MAP14') imports.push('TERRAIN_TILE_SOURCES');
            const localTerrain = id === 'MAP15' ? `
await db.loadGeoTiff({
  geotiffFileUrl: '/data/niteroi-elevation.tif',
  sourceCrs: 'EPSG:3395',
  outputTableName: 'elevation',
});
const elevation = await db.getRaster('elevation');` : '';
            return `import { AutkDb } from '@urban-toolkit/autk-db';
import { ${imports.join(', ')} } from '@urban-toolkit/autk-map';
// Add autarkDbAssets() from '@urban-toolkit/autk-db/vite' to your Vite plugins.
import { duckdbBundles } from 'virtual:autark-db-assets';

const db = new AutkDb();
await db.init({ duckdbBundles });
await db.loadOsm({
  pbfFileUrl: '/data/niteroi.osm.pbf',
  queryArea: { bbox: [-43.14, -22.97, -43.03, -22.85] },
  autoLoadLayers: { layers: ['parks'] },
});
const parks = await db.getLayer('table_osm_parks');${localTerrain}
await db.destroy();

const map = new AutkMap(document.querySelector('canvas')!);
window.addEventListener('pagehide', () => map.destroy(), { once: true });
await map.init();
map.setView({ center: { latitude: -22.9, longitude: -43.1 }, zoom: 13 });
${exampleCode(id, state)}
map.draw();`;
        }
        case 'DB03': return variant === 'rgb' ? `${DB_MAP}
await db.loadGeoTiff({
  geotiffFileUrl: '/data/lisbon-corine-2018-rgb.tif',
  sourceCrs: 'EPSG:4326',
  outputTableName: 'land_cover',
  resampleMethod: 'nearest',
});
map.loadCollection('land_cover', {
  collection: await db.getRaster('land_cover'),
  type: 'raster',
  property: ['band_1', 'band_2', 'band_3'],
});
map.fitBounds();
map.draw();` : `${DB_MAP.replace("import { AutkMap }", "import { ColorMapDomainStrategy, ColorMapInterpolator } from '@urban-toolkit/autk-core';\nimport { AutkMap }")}
await db.loadGeoTiff({
  geotiffFileUrl: '/data/lisbon-population-2020.tif',
  sourceCrs: 'EPSG:4326',
  outputTableName: 'population',
});
map.loadCollection('population', {
  collection: await db.getRaster('population'),
  type: 'raster',
  property: 'band_1',
});
map.updateColorMap('population', { colorMap: {
  interpolator: ColorMapInterpolator.SEQ_YL_OR_RD,
  domainSpec: { type: ColorMapDomainStrategy.PERCENTILE, params: [0, 98] },
} });
map.updateRenderInfo('population', { isColorMap: true });
map.fitBounds();
map.draw();`;
        case 'MAP12': return `${TILES}
map.setView({ center: { latitude: -22.9, longitude: -43.1 }, zoom: 13 });
map.loadTiles('imagery', { source: TILE_SOURCES.${provider} });
map.loadTerrain({ source: TERRAIN_TILE_SOURCES.awsTerrarium });
map.draw();`
            .replace("import { AutkMap, TILE_SOURCES }", "import { AutkMap, TERRAIN_TILE_SOURCES, TILE_SOURCES }");
        case 'PLOT01': return `import { AutkPlot } from '@urban-toolkit/autk-plot';
import type { FeatureCollection } from 'geojson';

const collection: FeatureCollection = await fetch('/data/mnt_neighs_proj.geojson').then(r => r.json());
const total = collection.features.reduce((sum, f) => sum + f.properties!.shape_area, 0);
for (const { properties } of collection.features) {
  properties!.areaShare = 100 * properties!.shape_area / total;
}

const host = document.body.appendChild(document.createElement('div'));
${exampleCode(id, state)}`;
        case 'PLOT02':
        case 'PLOT08': return `${neighborhoodPlot(id)}
${exampleCode(id, state)}`;
        case 'PLOT03': return `import { ensureAutkIds } from '@urban-toolkit/autk-core';
${neighborhoodPlot(id)}
const neighborhoodIds = ensureAutkIds(collection).features
  .filter(f => f.properties!.cdta2020 === 'MN06')
  .map(f => f.autkId);

const histogram = new AutkPlot(host, {
  type: 'barchart', collection, attributes: { axis: ['areaKm2', '@transform'] },
  transform: { preset: 'binning-1d' },
  labels: { axis: ['Area (km²)', 'Number of neighborhoods'] },
  ticks: { x: { label: (range: string) => range.replace('-', '–') } },
});
${exampleCode(id, state)}`;
        case 'PLOT04': return `${neighborhoodPlot(id)}
const plot = new AutkPlot(host, {
  type: 'heatmatrix', collection, events: [PlotEvent.CLICK],
  attributes: { axis: ['areaKm2', 'perimeterKm'], color: '@transform' },
  transform: { preset: 'binning-2d' },
  labels: { axis: ['Area (km²)', 'Perimeter (km)'] },
});
${exampleCode(id, state)}`;
        case 'PLOT05': return `import { AutkPlot, PlotEvent } from '@urban-toolkit/autk-plot';
${neighborhoodSource(id)}

const labels = { axis: ['Neighborhood', 'Area (km²)', 'Perimeter (km)'] };
const style = { columnFormats: { areaKm2: '.2f', perimeterKm: '.2f' } };
const host = document.body.appendChild(document.createElement('div'));
${exampleCode(id, state)}`;
        case 'PLOT06': return `${neighborhoodPlot(id)}
const plot = new AutkPlot(host, {
  type: 'parallel-coordinates', collection, events: [PlotEvent.BRUSH_Y],
  attributes: { axis: ['areaKm2', 'perimeterKm', 'cdta2020'] },
  labels: { axis: ['Area (km²)', 'Perimeter (km)', 'District (CDTA)'] },
});
${exampleCode(id, state)}`;
        case 'PLOT07': return `${NOISE_REPORTS}
const collection: FeatureCollection<null> = {
  type: 'FeatureCollection',
  features: reports.map(({ date }) => {
    const [month, day, year] = date.slice(0, 10).split('/');
    const events = [{ timestamp: [year, month, day].join('-') }];
    return { type: 'Feature', geometry: null, properties: { events } };
  }),
};
${exampleCode(id, state)}`;
        case 'PLOT09': return `import { AutkMap } from '@urban-toolkit/autk-map';
import { AutkPlot, PlotEvent } from '@urban-toolkit/autk-plot';
${neighborhoodSource(id)}

const map = new AutkMap(document.body.appendChild(document.createElement('canvas')));
await map.init();
map.loadCollection('neighborhoods', { collection });
map.fitBounds();
map.draw();

const host = () => document.body.appendChild(document.createElement('div'));
const scatter = new AutkPlot(host(), {
  type: 'scatterplot', collection, attributes: { axis: ['areaKm2', 'perimeterKm'] },
  labels: { axis: ['Area (km²)', 'Perimeter (km)'] },
  events: [PlotEvent.BRUSH], height: 300,
});
const histogram = new AutkPlot(host(), {
  type: 'barchart', collection, attributes: { axis: ['areaKm2', '@transform'] },
  labels: { axis: ['Area (km²)', 'Neighborhoods'] },
  ticks: { x: { label: (range: string) => range.replace('-', '–') } },
  transform: { preset: 'binning-1d', options: { bins: 9 } }, height: 360,
});
${exampleCode(id, state)}`;
        case 'PLOT10': return `import { AutkPlot } from '@urban-toolkit/autk-plot';

// Each day has 24 hourly counts of noise reports.
const collection = await fetch('/data/manhattan-noise-hourly.geojson').then(r => r.json());
const host = document.body.appendChild(document.createElement('div'));
const plot = new AutkPlot(host, {
  type: 'linechart', collection, attributes: { axis: ['hourly'], series: 'group' },
  transform: { preset: 'reduce-series', options: { reducer: 'avg' } },
  labels: { axis: ['Hour of day', 'Reports per day'] },
});
${exampleCode(id, state)}`;
        case 'PLOT11': return `import { AutkPlot } from '@urban-toolkit/autk-plot';

const midtownCenter = await fetch('/data/taxi-midtown-center.geojson').then(r => r.json());
const midtownEast = await fetch('/data/taxi-midtown-east.geojson').then(r => r.json());
const host = document.body.appendChild(document.createElement('div'));
const plot = new AutkPlot(host, {
  type: 'barchart', collection: midtownCenter,
  attributes: { axis: ['minutes', 'share'], series: 'airport' },
  labels: { axis: ['Trip duration (min)', 'Share of trips'] },
});
setTimeout(() => {
  ${exampleCode(id, state)}
}, 2000);`;
        case 'PLOT12': return `${TAXI_TRIPS}
const route = trips.filter(t => t.pickup === '237' && t.dropoff === '230');
const scales = { x: { domain: [0, 120] }, y: { domain: [0, 80] } } as const;
for (const weekend of ['0', '1']) {
  const group = weekend === '0' ? 'Weekday' : 'Weekend';
  const host = document.body.appendChild(document.createElement('div'));
  const collection: FeatureCollection<null> = {
    type: 'FeatureCollection',
    features: route.filter(t => t.weekend === weekend).map(t => ({
      type: 'Feature', geometry: null, properties: { minutes: +t.seconds / 60, fare: +t.cents / 100 },
    })),
  };
  const plot = new AutkPlot(host, {
    type: 'scatterplot', collection, scales,
    labels: { title: group, axis: ['Trip duration (min)', 'Fare (USD)'] },
    attributes: { axis: ['minutes', 'fare'] },
  });
  ${exampleCode(id, state).replace(/\n/g, '\n  ')}
}`;
        case 'DB05': return `${DB_MAP}
await db.loadGeojson({ geojsonFileUrl: '/data/mnt_neighs.geojson', outputTableName: 'neighborhoods' });
await db.loadCsv({ csvFileUrl: '/data/noise.csv', outputTableName: 'noise', geometryColumns: true });

await db.spatialQuery({
  tableRootName: 'neighborhoods',
  tableJoinName: 'noise',
  groupBy: [{ column: 'Unique Key', aggregateFn: 'count' }],
});

const neighborhoods = await db.getLayer('neighborhoods');
map.loadCollection('neighborhoods', { collection: neighborhoods });
map.updateThematic('neighborhoods', {
  collection: neighborhoods,
  property: 'properties.sjoin.count.noise',
});
map.updateRenderInfo('neighborhoods', { isColorMap: true });
map.fitBounds();
map.draw();`;
        case 'DB06': return `${DB_MAP}
await db.loadGeojson({ geojsonFileUrl: '/data/mnt_neighs.geojson', outputTableName: 'neighborhoods' });
for (const table of ['noise', 'parking']) {
  await db.loadCsv({ csvFileUrl: \`/data/\${table}.csv\`, outputTableName: table, geometryColumns: true });
}
${exampleCode(id, state)}

const neighborhoods = await db.getLayer('neighborhoods');
await db.destroy();
console.table(neighborhoods.features.map(f => ({
  neighborhood: f.properties?.ntaname, ...f.properties?.sjoin.count,
})));

map.loadCollection('neighborhoods', { collection: neighborhoods });
map.updateThematic('neighborhoods', {
  collection: neighborhoods,
  property: 'properties.sjoin.count.noise',
});
map.updateRenderInfo('neighborhoods', { isColorMap: true });
map.fitBounds();
map.draw();`;
        case 'DB07': {
            const layer = variant === 'buildings' ? 'buildings' : 'roads';
            return `${DB_MAP}
await db.loadOsm({
  pbfFileUrl: '/data/lower_mnt.osm.pbf',
  queryArea: { bbox: [-74.019, 40.700, -74.003, 40.714] },
  autoLoadLayers: { layers: ['${layer}'] },
});
await db.loadCsv({
  csvFileUrl: '/data/noise_manhattan_clean.csv',
  outputTableName: 'noise',
  geometryColumns: { latColumnName: 'latitude', longColumnName: 'longitude' },
  sourceCrs: 'EPSG:4326',
});

${exampleCode(id, state)}

const nearby = await db.getLayer(target);
map.loadCollection(target, { collection: nearby, type: '${layer}' });
map.updateThematic(target, { collection: nearby, property: 'properties.sjoin.count.noise' });
map.updateRenderInfo(target, { isColorMap: true });
map.loadCollection('noise', { collection: await db.getLayer('noise'), type: 'points' });
map.updateRenderInfo('noise', { pointSize: 12, color: { r: 46, g: 65, b: 116, alpha: 1 } });
map.fitBounds();
map.draw();`;
        }
        case 'DB08': return `${DB_MAP}
// Use the OSM boundary to set the heatmap extent.
await db.loadOsm({
  pbfFileUrl: '/data/lower_mnt.osm.pbf',
  queryArea: { bbox: [-74.019, 40.700, -74.003, 40.714] },
  autoLoadLayers: { layers: ['surface'] },
});
await db.loadCsv({
  csvFileUrl: '/data/noise_manhattan_clean.csv',
  outputTableName: 'noise',
  geometryColumns: { latColumnName: 'latitude', longColumnName: 'longitude' },
  sourceCrs: 'EPSG:4326',
});

${exampleCode(id, state)}

const heatmap = await db.getRaster('heatmap');
await db.destroy();
map.loadCollection('heatmap', { collection: heatmap, type: 'raster', property: 'band_1' });
map.updateRenderInfo('heatmap', { isColorMap: true });
map.fitBounds();
map.draw();`;
        case 'COMPUTE01': return `import { ComputeGpgpu } from '@urban-toolkit/autk-compute';

const collection = await fetch('/data/mnt_neighs.geojson').then(r => r.json());
${exampleCode(id, state)}

console.table(result.features.map(({ properties }) => ({
  neighborhood: properties!.ntaname,
  compactness: properties!.compute.compactness,
})));`;
        case 'COMPUTE02': return `import { ComputeRender } from '@urban-toolkit/autk-compute';
import { AutkDb, isVectorFeatureCollection } from '@urban-toolkit/autk-db';
// Add autarkDbAssets() from '@urban-toolkit/autk-db/vite' to your Vite plugins.
import { duckdbBundles } from 'virtual:autark-db-assets';

const db = new AutkDb();
await db.init({ duckdbBundles });
await db.setWorkspace('downtown', { crs: 'EPSG:32618', precisionGrid: 0.01 });
await db.loadOsm({
  pbfFileUrl: '/data/lower_mnt.osm.pbf',
  queryArea: { bbox: [-74.019, 40.700, -74.003, 40.714] },
  autoLoadLayers: { layers: ['roads', 'buildings'] },
});
const roads = await db.getLayer('table_osm_roads');
const buildings = await db.getLayer('table_osm_buildings');
await db.destroy();
if (!isVectorFeatureCollection(roads) || !isVectorFeatureCollection(buildings)) {
  throw new Error('Expected vector roads and buildings.');
}

${exampleCode(id, state)}
console.table(result.features.map(road => ({
  osmWay: road.id, street: road.properties!.name,
  skyPercent: 100 * road.properties!.compute.render.classes.sky,
})));`;
        case 'COMPUTE03': return `import { ComputeRender, type RenderLayer } from '@urban-toolkit/autk-compute';
import type { FeatureCollection } from 'geojson';

// Battery Maritime Building, neighbors, parks, water and ground in UTM 18N.
const { building, scene }: { building: FeatureCollection; scene: RenderLayer[] } =
  await fetch('/data/battery-maritime.json').then(response => response.json());

${windowRenderCode('runnable')}
console.table(result.features.map(f => {
  const { water, parks, sky } = f.properties!.compute.render.classes;
  return { window: f.autkId, water, parks, sky, score: ${weights.water} * water + ${weights.parks} * parks + ${weights.sky} * sky };
}));`;
        case 'COMPUTE04': return `import { ComputeRender, type RenderLayer, type RenderObjectMetric } from '@urban-toolkit/autk-compute';
import { computeGeometryCentroid } from '@urban-toolkit/autk-core';
import type { FeatureCollection, Point } from 'geojson';

// Look out from the Battery Maritime Building at its roof height in UTM 18N.
const data: { building: FeatureCollection; scene: RenderLayer[] } =
  await fetch('/data/battery-maritime.json').then(response => response.json());
const scene = data.scene.filter(layer => layer.type === 'buildings');
const [x, y] = computeGeometryCentroid(data.building.features[0].geometry)!;
const viewpoints: FeatureCollection<Point> = {
  type: 'FeatureCollection',
  features: [{ type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: [x, y, 29] } }],
};

${exampleCode(id, state)}
const objects: Record<string, RenderObjectMetric> = result.features[0].properties!.compute.render.objects;
console.table(Object.values(objects), ['autkId', 'sampleRatio']);`;
        case 'COMPUTE05': return `import { ComputeRaycast, type RaySceneInput } from '@urban-toolkit/autk-compute';
import type { FeatureCollection, Point } from 'geojson';

// From Church Street to the roof of One World Trade Center, in UTM 18N meters.
const data: { scene: RaySceneInput; origins: FeatureCollection<Point>; target: [number, number, number] } =
  await fetch('/data/church-street.json').then(response => response.json());
const { origins, target } = data;
const scene = await new ComputeRaycast().prepare(data.scene);
try {
  ${exampleCode(id, state).split('\n').join('\n  ')}
  const [observer] = result.collection.features;
  console.log(result.hitById(observer.autkId)?.distance ?? 'Clear');
} finally {
  await scene.dispose();
}`;
        case 'COMPUTE06': return `import { ComputeRender, type FeatureDirectionalInput, type Vector3 } from '@urban-toolkit/autk-compute';

// Fletcher Street in UTM 18N. Each June solstice direction represents 15 minutes.
const { scene: input, sunDirections }: { scene: FeatureDirectionalInput; sunDirections: Vector3[] } =
  await fetch('/data/fletcher-street.json').then(response => response.json());
const scene = await new ComputeRender().prepare(input);
try {
  ${exampleCode(id, state).split('\n').join('\n  ')}
  const [{ count, longestRun }] = result.byId.values();
  console.log({ totalMinutes: count * 15, longestMinutes: longestRun * 15 });
} finally {
  await scene.dispose();
}`;
        case 'COMPUTE07': return `import { ComputeRender, type RenderLayer, type RenderObjectMetric } from '@urban-toolkit/autk-compute';
import type { FeatureCollection } from 'geojson';

// One point on Fletcher Street and nearby buildings in UTM 18N.
const { scene }: { scene: { layers: RenderLayer[]; receivers: FeatureCollection } } =
  await fetch('/data/fletcher-street.json').then(response => response.json());
const { layers, receivers } = scene;
const viewpoints = { collection: receivers, sampling: { directions: 8 } };
const render = new ComputeRender();
${exampleCode(id, state)}
const objects: Record<string, RenderObjectMetric> = result.features[0].properties!.compute.render.objects;
console.table(Object.values(objects).map(({ autkId, coverage }) => ({ autkId, ...coverage })));`;
        case 'COMPUTE08': return `import { AutkComputeEngine } from '@urban-toolkit/autk-compute';
import { csvParse } from 'd3-dsv';
import type { FeatureCollection } from 'geojson';

const rows = csvParse(await fetch('/data/nyc-collisions-sample.csv').then(r => r.text()));
const collection: FeatureCollection<null> = {
  type: 'FeatureCollection',
  features: rows.map(row => ({
    type: 'Feature', geometry: null,
    properties: { borough: row.borough || 'Unknown', injured: Number(row.number_of_persons_injured) },
  })),
};
const engine = new AutkComputeEngine();
const input = {
  collection, variableMapping: { injured: 'injured' },
  wgslBody: 'return injured;', reduction: 'sum' as const, resultField: 'injured',
};
const groups = await engine.gpgpuPipeline({ ...input, scope: { type: 'group', groupBy: 'borough' } });
const total = await engine.gpgpuPipeline({ ...input, scope: { type: 'collection' } });
for (const { properties } of groups.features) console.log(properties!.borough, properties!.compute.injured);
console.log('Total', total.features[0].properties!.compute.injured);`;
        case 'COMPUTE17': return `import { AutkComputeEngine } from '@urban-toolkit/autk-compute';
import { lonLatToCrs } from '@urban-toolkit/autk-core';
import { csvParse } from 'd3-dsv';

const csv = await fetch('/data/manhattan-taxi-trips.csv').then(r => r.text());
const rides = csvParse(csv, r => {
  const [x, y] = lonLatToCrs('EPSG:32618', +r.pickup_lon, +r.pickup_lat);
  const [u, v] = lonLatToCrs('EPSG:32618', +r.dropoff_lon, +r.dropoff_lat);
  const km = Math.hypot(x - u, y - v) / 1000;
  return { type: 'Feature' as const, geometry: null, properties: { km, long: Number(+r.duration_sec >= 900) } };
});
const training = { type: 'FeatureCollection' as const, features: rides.slice(5) };
const testing = { type: 'FeatureCollection' as const, features: rides.slice(0, 5) };
const engine = new AutkComputeEngine();
${exampleCode(id, state)}
const predictions = await model.predict(testing);
console.table(predictions.features.map(({ properties: p }) => ({
  km: p!.km, probability: p!.compute.probability, actual: p!.long,
})));`;
        case 'COMPUTE16': return `import { AutkComputeEngine } from '@urban-toolkit/autk-compute';
import { ensureAutkIds } from '@urban-toolkit/autk-core';
import type { FeatureCollection, Point } from 'geojson';

type Node = { key: string; pharmacy: number; links: { to: string; meters: number }[] };
const network: FeatureCollection<Point, Node> = await fetch('/data/salzburg-junctions.geojson').then(r => r.json());
const collection = ensureAutkIds(network);
const ids = new Map(collection.features.map(f => [f.properties.key, f.autkId]));
const neighbors = new Map(collection.features.map(f => [
  f.autkId, f.properties.links.map(link => ({ id: ids.get(link.to)!, weight: link.meters })),
]));

const engine = new AutkComputeEngine();
${exampleCode(id, state)}
const junction = result.collection.features.find(f => f.properties!.key === 'n13051436943')!;
console.log('Meters to nearest pharmacy', junction.properties!.compute.distance);`;
        case 'COMPUTE15': return `import { csvParse } from 'd3-dsv';
import { lonLatToCrs } from '@urban-toolkit/autk-core';
import { GpuWorkspace } from '@urban-toolkit/autk-compute';

const csv = await fetch('/data/manhattan-taxi-trips.csv').then(r => r.text());
const pickups = csvParse(csv).flatMap(trip => {
  const [x, y] = lonLatToCrs('EPSG:32618', +trip.pickup_lon, +trip.pickup_lat);
  return [x - 582000, y - 4505000]; // Local meters in UTM zone 18N
});

await GpuWorkspace.run(async gpu => {
  const samples = await gpu.upload(new Float32Array(pickups), 2);
  const queries = await gpu.upload(new Float32Array(pickups.slice(0, 4)), 2);
  ${exampleCode(id, state)}
  console.log('Density per km² at the first two pickups', Array.from(await gpu.read(density), v => v * 1e6));
});`;
        case 'COMPUTE14': return `import { AutkComputeEngine } from '@urban-toolkit/autk-compute';
import { ensureAutkIds } from '@urban-toolkit/autk-core';
import type { FeatureCollection, Polygon } from 'geojson';

// Manhattan taxi pickup cells with at least ten positive fares.
type Cell = { x: number; y: number; fare: number };
const grid: FeatureCollection<Polygon, Cell> = await fetch('/data/taxi-grid.geojson').then(r => r.json());
const collection = ensureAutkIds(grid);
const neighbors = new Map(collection.features.map(({ autkId, properties: a }) => {
  const adjacent = collection.features.filter(({ properties: b }) =>
    Math.abs(a.x - b.x) + Math.abs(a.y - b.y) === 1);
  return [autkId, adjacent.map(f => f.autkId)];
}));

const engine = new AutkComputeEngine();
${exampleCode(id, state)}
console.log('Global Moran’s I', result.metrics.moranI);`;
        case 'COMPUTE13': return `import { GpuWorkspace } from '@urban-toolkit/autk-compute';

// NYC 311 illegal parking reports by local hour, January 1–10, 2025.
const hours: Record<string, number[]> = await fetch('/data/parking-hours.json').then(r => r.json());
function unit(zip: string) {
  const norm = Math.hypot(...hours[zip]);
  return hours[zip].map(n => n / norm);
}

await GpuWorkspace.run(async gpu => {
  const reference = await gpu.upload(unit('11205'), 24);
  const profiles = await gpu.upload([...unit('11373'), ...unit('11225')], 24);
  ${exampleCode(id, state).split('\n').join('\n  ')}
  console.log('11373 and 11225 vs 11205', Array.from(await gpu.read(similarities)));
});`;
        case 'COMPUTE12': return `import { ComputeRaycast, GpuWorkspace, type RenderLayer, type Vector3 } from '@urban-toolkit/autk-compute';
import type { FeatureCollection, Point } from 'geojson';

// Fletcher Street to the East River shoreline, in UTM 18N meters.
const { layers, origins, target }: { layers: RenderLayer[]; origins: FeatureCollection<Point>; target: Vector3 } =
  await fetch('/data/waterfront.json').then(r => r.json());
const scene = await new ComputeRaycast().prepare({ layers, coordinateOrigin: [target[0], target[1]] });
try {
  await GpuWorkspace.run(async gpu => {
    const query = { type: 'all', distinctBy: 'feature', maxHits: 32 } as const;
    ${exampleCode(id, state).split('\n').join('\n    ')}
    if (totals.truncated) throw new Error('Increase maxHits.');
    console.table(totals.features.filter(f => f.value > 0));
  });
} finally {
  await scene.dispose();
}`;
        case 'COMPUTE11': return `import { AutkComputeEngine } from '@urban-toolkit/autk-compute';
import { ensureAutkIds } from '@urban-toolkit/autk-core';
import { csvParse } from 'd3-dsv';

const csv = await fetch('/data/taxi-gallery-trips.csv').then(r => r.text());
const trips = ensureAutkIds({
  type: 'FeatureCollection',
  features: csvParse(csv, r => r.pickup === '132' ? {
    type: 'Feature' as const, geometry: null,
    properties: { hour: +r.hour, minutes: +r.seconds / 60 },
  } : null),
});
const windows = ensureAutkIds({
  type: 'FeatureCollection',
  features: [6, 7].map(start => ({ type: 'Feature' as const, geometry: null, properties: { start } })),
});
const members = new Map(windows.features.map(({ autkId, properties: { start } }) => [
  autkId, trips.features.filter(t => t.properties.hour >= start && t.properties.hour < start + 3)
    .map(t => t.autkId),
]));

const engine = new AutkComputeEngine();
const result = await engine.gpgpuPipeline({
  collection: windows, variableMapping: {},
  scope: { type: 'feature-set', set: { collection: trips, variableMapping: { duration: 'minutes' }, members } },
  wgslBody: \`var sum = 0.0;
    for (var i = 0u; i < setSize; i++) { sum += durationAt(i); }
    return sum / f32(setSize);\`,
  resultField: 'meanMinutes',
});
console.table(result.features.map(f => ({
  start: f.properties!.start, meanMinutes: f.properties!.compute.meanMinutes,
})));`;
        case 'COMPUTE10': return `import { AutkComputeEngine } from '@urban-toolkit/autk-compute';
import { csvParse } from 'd3-dsv';
import type { FeatureCollection } from 'geojson';

const csv = await fetch('/data/manhattan-taxi-trips.csv').then(r => r.text());
const rides = csvParse(csv, r => +r.fare_usd > 0 ? {
  type: 'Feature' as const, geometry: null,
  properties: { minutes: +r.duration_sec / 60, fare: +r.fare_usd },
} : null);
const training: FeatureCollection<null> = { type: 'FeatureCollection', features: rides.slice(5) };
const testing: FeatureCollection<null> = { type: 'FeatureCollection', features: rides.slice(0, 5) };

const engine = new AutkComputeEngine();
const model = await engine.fit({
  algorithm: 'linear-regression', collection: training,
  attributes: ['minutes'], target: 'fare', resultField: 'estimate',
});
const predictions = await model.predict(testing);
console.table(predictions.features.map(({ properties: p }) => ({
  fare: p!.fare, estimate: p!.compute.estimate,
})));`;
        case 'COMPUTE09': return `import { AutkComputeEngine } from '@urban-toolkit/autk-compute';
import { csvParse } from 'd3-dsv';
import type { FeatureCollection } from 'geojson';

const rows = csvParse(await fetch('/data/manhattan-taxi-trips.csv').then(r => r.text()));
const collection: FeatureCollection<null> = {
  type: 'FeatureCollection',
  features: rows.filter(row => +row.fare_usd > 0).map(row => ({
    type: 'Feature', geometry: null,
    properties: { minutes: +row.duration_sec / 60, fare: +row.fare_usd },
  })),
};
const engine = new AutkComputeEngine();
const pipeline = engine.pipeline([
  { algorithm: 'standardize' },
  { algorithm: 'kmeans', parameters: { k: 4, seed: 42 }, resultField: 'cluster' },
]);
const model = await pipeline.fit({ collection, attributes: ['minutes', 'fare'] });
const trips = await model.predict(collection);
console.table(trips.features.slice(0, 10).map(({ properties: p }) => ({
  minutes: p!.minutes, fare: p!.fare, cluster: p!.compute.cluster,
})));`;
        case 'DB09': return `import { AutkDb, selectionSql, type TableLayout } from '@urban-toolkit/autk-db';
// In vite.config.ts, add autarkDbAssets() from '@urban-toolkit/autk-db/vite' to plugins.
import { duckdbBundles } from 'virtual:autark-db-assets';
import { AutkMap, MapEvent } from '@urban-toolkit/autk-map';

const db = new AutkDb();
await db.init({ duckdbBundles });
await db.loadCsv({ csvFileUrl: '/data/manhattan-taxi-trips.csv', outputTableName: 'trips' });

const canvas = document.querySelector('canvas')!;
const map = new AutkMap(canvas, { crs: 'EPSG:3857', showUi: { selection: true } });
await map.init();
const trips: TableLayout = {
  pickup: { location: ['pickup_lon', 'pickup_lat'] },
  dropoff: { location: ['dropoff_lon', 'dropoff_lat'] },
};

// Draw two regions, then drag a flow arrow from pickup to dropoff.
let queryTicket = 0;
map.events.on(MapEvent.NAMED_SELECTION, async ({ selections }) => {
  const ticket = ++queryTicket;
  ${exampleCode(id, state)}
  if (clauses.length === 0) return;

  const where = clauses.map(clause => \`(\${clause})\`).join(' OR ');
  const hourly = await db.rawQuery({
    query: \`SELECT hour, count(*) AS trips FROM trips WHERE \${where} GROUP BY hour ORDER BY hour\`,
    output: { type: 'RETURN_OBJECT' },
  });
  if (ticket === queryTicket) console.log('Hourly flow counts:', hourly);
});

const manhattan = await fetch('/data/mnt_neighs.geojson').then(response => response.json());
map.loadCollection('manhattan', { collection: manhattan, sourceCrs: 'EPSG:4326' });
map.fitBounds();
map.draw();`;
        default: throw new Error(`Missing source excerpt for ${id}`);
    }
}

const DB_MAP = `import { AutkDb } from '@urban-toolkit/autk-db';
// In vite.config.ts, add autarkDbAssets() from '@urban-toolkit/autk-db/vite' to plugins.
import { duckdbBundles } from 'virtual:autark-db-assets';
import { AutkMap } from '@urban-toolkit/autk-map';

const db = new AutkDb();
await db.init({ duckdbBundles });

const map = new AutkMap(document.querySelector('canvas')!);
await map.init();
`;

const D03_CITIES: Record<string, { workspace: string; table: string; file: string; input: 'url' | 'object' }> = {
    paris: { workspace: 'paris', table: 'arrondissements', file: 'paris-arrondissements.geojson', input: 'url' },
    new_york: { workspace: 'new_york', table: 'neighborhoods', file: 'mnt_neighs.geojson', input: 'object' },
    chicago: { workspace: 'chicago', table: 'community_areas', file: 'chi-community-areas.geojson', input: 'object' },
};

const TILES = `import { AutkMap, TILE_SOURCES } from '@urban-toolkit/autk-map';

const map = new AutkMap(document.querySelector('canvas')!);
await map.init();
`;

function neighborhoodPlot(id: string): string {
    const events = id === 'PLOT04' || id === 'PLOT06' ? ', PlotEvent' : '';
    return `import { AutkPlot${events} } from '@urban-toolkit/autk-plot';
${neighborhoodSource(id)}

const host = document.body.appendChild(document.createElement('div'));`;
}

function neighborhoodSource(id: string): string {
    const perimeter = id === 'PLOT03' || id === 'PLOT08' ? '' : '\n  properties!.perimeterKm = properties!.shape_leng * kmPerSurveyFoot;';
    return `import type { FeatureCollection } from 'geojson';

const collection: FeatureCollection = await fetch('/data/mnt_neighs_proj.geojson').then(r => r.json());
const kmPerSurveyFoot = (1200 / 3937) / 1000;
for (const { properties } of collection.features) {
  properties!.areaKm2 = properties!.shape_area * kmPerSurveyFoot ** 2;${perimeter}
}`;
}

const PLOT_CSV = `import { AutkPlot } from '@urban-toolkit/autk-plot';
import { csvParse } from 'd3-dsv';
import type { FeatureCollection } from 'geojson';
`;

const NOISE_REPORTS = `${PLOT_CSV}
const reports = csvParse(await fetch('/data/noise_manhattan_clean.csv').then(r => r.text()));
const host = document.body.appendChild(document.createElement('div'));`;

const TAXI_TRIPS = `${PLOT_CSV}
const trips = csvParse(await fetch('/data/taxi-gallery-trips.csv').then(r => r.text()));`;
