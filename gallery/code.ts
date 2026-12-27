import { windowRenderCode } from './src/autk-compute/view-score';
import { berlinColoring } from './src/autk-map/berlin-colors';
import { uiExcerpt } from './src/autk-ui/example-source';
import { COMPACTNESS_WGSL } from './src/autk-compute/attribute-kernels';

const LOAD_IMAGERY = "map.loadTiles('imagery', { source: TILE_SOURCES.osmLight });";
const LOAD_PARKS = "map.loadCollection('parks', { collection: parks, type: 'parks' });";
const LOAD_TERRAIN = 'map.loadTerrain({ source: TERRAIN_TILE_SOURCES.awsTerrarium });';

/** The exact API calls for each feature; the runnable program is under "Minimal runnable example". */
export function exampleCode(id: string, state: Record<string, string>): string {
    const provider = state['source-select'] || 'osmLight';
    const variant = state.variant;
    const lesson = uiExcerpt(id);
    if (lesson) return lesson;
    switch (id) {
        case 'MAP16': return `const source = await createCogTileSource({ url: '/data/rgb-imagery.tif', attribution: 'Autark sample' });
map.loadTiles('image', { source });
map.updateColorMap('image', { colorMap: {
  interpolator: ColorMapInterpolator.${state['tile-palette'] === 'magma' ? 'SEQ_MAGMA' : 'SEQ_VIRIDIS'},
  domainSpec: { type: ColorMapDomainStrategy.USER, params: [0, 255] },
} });
map.updateRasterBand('image', { band: ${state['tile-band'] || '0'} });`;
        case 'MAP17':
        case 'MAP18': return `map.loadTiles('image', { source, pickZoom: ${id === 'MAP17' ? 15 : 10} });
map.updateRenderInfo('image', { isClick: true, isHover: true });
map.events.on(MapEvent.CLICK, event => {
  if (event.kind === 'tile') console.log(event.selection.size, event.hit);
});`;
        case 'PLOT13': return `const plot = new AutkPlot(host, {
  ...config, collection, width: 'auto', touchMode: 'scroll', preserveBrushOnResize: 'data',
});
view.onChange(({ mode }) => plot.setTouchMode(mode));`;
        case 'MAP01': {
            const [layer, type, style] = variant === 'lines'
                ? ['neighborhood-boundaries', ", type: 'polylines'", "map.updateRenderInfo('neighborhood-boundaries', { polylinesWidth: 120 });\n"]
                : variant === 'points'
                    ? ['neighborhood-centers', ", type: 'points'", "map.updateRenderInfo('neighborhood-centers', { pointSize: 160 });\n"]
                    : ['neighborhoods', '', ''];
            return `map.loadCollection('${layer}', { collection${type} });\n${style}`;
        }
        case 'MAP02': return `const map = new AutkMap(canvas, { crs: '${state.crs || 'EPSG:3395'}' });
map.loadCollection('community-areas', {
  collection,              // longitude/latitude
  sourceCrs: 'EPSG:4326',  // projected into the workspace CRS
});`;
        case 'DB01': {
            const city = state.workspace || 'paris';
            const [workspace, load, layer] = city === 'new_york'
                ? ['new_york', "geojsonObject: collection", 'neighborhoods']
                : city === 'chicago'
                    ? ['chicago', "geojsonObject: collection", 'community_areas']
                    : ['paris', "geojsonFileUrl: '/data/paris-arrondissements.geojson'", 'arrondissements'];
            return `await db.setWorkspace('${workspace}');
await db.loadGeojson({ ${load}, outputTableName: '${layer}' });
map.loadCollection('${layer}', { collection: await db.getLayer('${layer}') });`;
        }
        case 'DB02': return `const wkt = { wktColumnName: 'wkt' };
await db.loadCsv({ csvFileUrl: '/data/london-boroughs.csv',
  outputTableName: 'boroughs', geometryColumns: wkt });
await db.loadJson({ jsonFileUrl: '/data/london-tube-lines.json',
  outputTableName: 'tube_lines', geometryColumns: wkt });
await db.loadCsv({ csvFileUrl: '/data/london-tube-entrances.csv',
  outputTableName: 'tube_entrances',
  geometryColumns: { latColumnName: 'lat', longColumnName: 'lon' } });`;
        case 'MAP03': return `const points = storm.features.filter(f => f.geometry.type === 'Point');
const lines = storm.features.filter(f => f.geometry.type === 'LineString');
const polygons = storm.features.filter(f => f.geometry.type === 'Polygon');
map.loadCollection('position', { collection: { ...storm, features: points }, type: 'points' });`;
        case 'DB04': return `await db.loadOsm({
  pbfFileUrl: '/data/monaco.osm.pbf',
  queryArea: ${variant === 'place' || variant === 'tags' ? "{ geocodeArea: 'Monaco', areas: ['Monaco'] }" : '{ bbox: [7.405, 43.720, 7.445, 43.7525] }'},${variant === 'tags' ? "\n  tagSets: [{ name: 'cafes', type: 'points', tags: [{ key: 'amenity', value: 'cafe' }] }]," : ''}
  autoLoadLayers: { layers: ${variant === 'tags' ? "['surface', 'parks', 'water', 'roads']" : "['surface', 'parks', 'water', 'roads', 'buildings']"} },
});`;
        case 'MAP04': return `map.events.on(MapEvent.CLICK, ({ kind, selection }) => {
  if (kind !== 'feature') return;
  console.log('Selected buildings', getFeatures(buildings, selection));
});`;
        case 'MAP05': return `map.setSkipped('buildings', ids);
map.setSkipped('buildings', []);`;
        case 'MAP06': return `map.camera.resetCamera(up, lookAt, eye);`;
        case 'MAP07': {
            const { interpolator, property, domain } = berlinColoring(variant);
            const strategy = domain ? 'USER, params: categories' : 'PERCENTILE';
            return `map.updateColorMap('ortsteile', { colorMap: {
  interpolator: ColorMapInterpolator.${interpolator},
  domainSpec: { type: ColorMapDomainStrategy.${strategy} },
} });
map.updateThematic('ortsteile', { collection: ortsteile, property: 'properties.${property}' });`;
        }
        case 'MAP08': return `// Before init(): the style applies to every layer loaded after it.
map.style.setPredefinedStyle('${variant || 'google'}');`;
        case 'MAP09': return `map.updateRenderInfo('salzburg-districts', {
  opacity: ${state['district-opacity'] || '0.3'},
  showBorders: ${state['show-borders'] !== 'false'},
});`;
        case 'MAP10': return `map.loadTiles('imagery', { source: TILE_SOURCES.${provider} });`;
        case 'DB03': return variant === 'rgb'
            ? `await db.loadGeoTiff({ geotiffFileUrl: '/data/lisbon-corine-2018-rgb.tif',
  sourceCrs: 'EPSG:4326', outputTableName: 'land_cover', resampleMethod: 'nearest' });
map.loadCollection('land_cover', {
  collection: await db.getRaster('land_cover'),
  type: 'raster',
  property: ['band_1', 'band_2', 'band_3'], // RGB bands
});`
            : `await db.loadGeoTiff({ geotiffFileUrl: '/data/lisbon-population-2020.tif',
  sourceCrs: 'EPSG:4326', outputTableName: 'population' });
map.loadCollection('population', {
  collection: await db.getRaster('population'),
  type: 'raster',
  property: 'band_1',
});`;
        case 'MAP11': return `${LOAD_IMAGERY}\n${LOAD_PARKS}`;
        case 'MAP12': return `map.setView({ center: { latitude: -22.9, longitude: -43.1 }, zoom: 13 });
map.loadTiles('imagery', { source: TILE_SOURCES.${provider} });
${LOAD_TERRAIN}`;
        case 'MAP13': return `${LOAD_IMAGERY}\n${LOAD_PARKS}\n${LOAD_TERRAIN}`;
        case 'MAP14': return `${LOAD_PARKS}\n${LOAD_TERRAIN}`;
        case 'MAP15': return `${LOAD_PARKS}
map.loadTerrain({
  source: { collection: elevation, property: 'band_1' }
});`;
        case 'PLOT01': return `new AutkPlot(host, {
  type: 'barchart', collection, attributes: { axis: ['cdta2020', '@transform'] },
  transform: { preset: 'binning-1d', options: { reducer: 'sum', value: 'areaShare' } },
});`;
        case 'PLOT02': return `new AutkPlot(host, {
  type: 'scatterplot', collection, attributes: { axis: ['areaKm2', 'perimeterKm'] },
  labels: { axis: ['Area (km²)', 'Perimeter (km)'] },
});`;
        case 'PLOT03': return `histogram.setSelection(neighborhoodIds);`;
        case 'PLOT04': return `plot.events.on(PlotEvent.CLICK, ({ selection }) => {
  console.log('Provenance', plot.provenance.direct(selection));
});`;
        case 'PLOT05': return `new AutkPlot(host, {
  type: 'table', collection, labels, style, events: [PlotEvent.CLICK],
  attributes: { axis: ['ntaname', 'areaKm2', 'perimeterKm'] },
});`;
        case 'PLOT06': return `plot.setBrushExtent({
  dimension: 'areaKm2',
  data: { y: { kind: 'numeric', domain: [1, 2] } },
});`;
        case 'PLOT07': return `new AutkPlot(host, {
  type: 'linechart', collection, attributes: { axis: ['events', '@transform'] },
  transform: { preset: 'binning-events', options: { resolution: 'day' } },
});`;
        case 'PLOT08': return `new AutkPlot(host, {
  type: 'boxplot', collection, attributes: { axis: ['cdta2020', 'areaKm2', '@transform'] },
  transform: { preset: 'box-stats' }, labels: { axis: ['District (CDTA)', 'Area (km²)'] },
});`;
        case 'PLOT09': return `scatter.events.on(PlotEvent.BRUSH, ({ selection }) => {
  histogram.setSelection(selection);
  map.setSelection('neighborhoods', selection);
});`;
        case 'PLOT10': return `plot.setAnnotations([
  { id: 'night', type: 'band', x: ['0', '5'], label: 'Overnight' },
  { id: 'peak', type: 'point', series: 'Weekends', x: '8', label: 'Weekend peak' },
]);`;
        case 'PLOT11': return `plot.updateCollection(midtownEast);`;
        case 'PLOT12': return `plot.setAnnotations([
  { id: 'trend', type: 'line', fit: 'linear' },
  { id: 'center', type: 'point', x: 'mean', y: 'mean', label: 'Centroid' },
]);`;
        case 'DB05': return `await db.spatialQuery({
  tableRootName: 'neighborhoods',
  tableJoinName: 'noise',
  groupBy: [{ column: 'Unique Key', aggregateFn: 'count' }],
});`;
        case 'DB06': return `for (const tableJoinName of ['noise', 'parking']) {
  await db.spatialQuery({
    tableRootName: 'neighborhoods',
    tableJoinName,
    groupBy: [{ column: 'Unique Key', aggregateFn: 'count' }],
  });
}`;
        case 'DB07': return `const target = ${variant === 'buildings' ? "'table_osm_buildings'" : "'table_osm_roads'"};
await db.spatialQuery({
  tableRootName: target,
  tableJoinName: 'noise',
  near: { distance: 200, useCentroid: ${state.measure !== 'geometry'} },
  groupBy: [{ column: 'key', aggregateFn: 'count' }],
});`;
        case 'DB08': {
            const cells = variant === 'veryFine' ? 240 : variant === 'fine' ? 120 : 60;
            return `await db.buildHeatmap({
  tableJoinName: 'noise',
  near: { distance: ${Number(state.radius ?? 200)} },
  outputTableName: 'heatmap',
  grid: { rows: ${cells}, columns: ${cells} },
  smoothingSigma: ${Number(state.sigma ?? 2)},
  groupBy: [{ column: 'key', aggregateFn: 'count' }],
});`;
        }
        case 'COMPUTE01': return `const result = await new ComputeGpgpu().run({
  collection, variableMapping: { area: 'shape_area', perimeter: 'shape_leng' },
  wgslBody: '${COMPACTNESS_WGSL}', resultField: 'compactness',
});`;
        case 'COMPUTE02': return `const result = await new ComputeRender().run({
  layers: [{ id: 'buildings', collection: buildings, type: 'buildings' }],
  viewpoints: { collection: roads, sampling: { directions: 1, pitchDeg: 90 } },
  aggregation: { type: 'classes', includeBackground: true, backgroundLayerType: 'sky' },
});`;
        case 'COMPUTE03': return windowRenderCode('focus');
        case 'COMPUTE04': return `const result = await new ComputeRender().run({
  layers: scene,
  viewpoints: { collection: viewpoints, sampling: { directions: 36 } },
  aggregation: { type: 'objects' },
});`;
        case 'COMPUTE05': return `const result = await scene.run({
  origins,
  sampling: { type: 'target', target },
  query: { type: 'closest' },
});`;
        case 'COMPUTE06': return `const result = await scene.run({
  sampling: { type: 'directions', directions: sunDirections },
  resolution: 1024,
  biasMeters: 1,
});`;
        case 'COMPUTE07': return `const result = await render.run({
  layers, viewpoints,
  aggregation: { type: 'objects', coverage: 'tile-pixels' },
});`;
        case 'COMPUTE08': return `const groups = await engine.gpgpuPipeline({
  ...input, scope: { type: 'group', groupBy: 'period' },
});
const total = await engine.gpgpuPipeline({ ...input, scope: { type: 'collection' } });`;
        case 'COMPUTE17': return `const model = await engine.fit({
  algorithm: 'logistic-regression', collection: training, resultField: 'probability',
  attributes: ['km'], target: 'long', parameters: { output: 'probability' },
});`;
        case 'COMPUTE16': return `const result = await engine.run({
  algorithm: 'multi-source-shortest-path',
  collection, attributes: ['pharmacy'], weights: { neighbors },
});`;
        case 'COMPUTE15': return `const density = await gpu.kernelDensity(queries, samples, 200);`;
        case 'COMPUTE14': return `const result = await engine.run({
  algorithm: 'moran-i', collection, attributes: ['fare'],
  weights: { neighbors },
});`;
        case 'COMPUTE13': return `const similarities = await gpu.multiply(
  profiles, await gpu.transpose(reference),
);`;
        case 'COMPUTE12': return `const counts = await scene.createFeatureCounts(gpu);
await counts.add({ origins, sampling: { type: 'target', target }, query });
const totals = await counts.read();`;
        case 'COMPUTE11': return `const result = await engine.gpgpuPipeline({
  ...input,
  scope: { type: 'feature-set', set: { collection: trips, variableMapping, members } },
});`;
        case 'COMPUTE10': return `const model = await engine.fit({
  algorithm: 'linear-regression', collection: training,
  attributes: ['km', 'minutes'], target: 'fare',
});
const predictions = await model.predict(testing);`;
        case 'COMPUTE09': return `const pipeline = engine.pipeline([
  { algorithm: 'standardize' },
  { algorithm: 'kmeans', parameters: { k: 4, seed: 42 }, resultField: 'cluster' },
]);`;
        case 'DB09': return `const clauses = selections
    .filter(selection => selection.flows.length > 0)
    .map(selection => selectionSql(selection, trips, { flow: ['pickup', 'dropoff'] }));`;
        case 'UI01': return `const view = choices({
  style: omitDefault(choice(['light', 'dark', 'osm'], 'light')),
  palette: omitDefault(choice(['blues', 'reds'], 'blues')),
});
bindUrl(view, { part: 'hash' });

const styleControl = segmented(view, 'style', { label: 'Map style', text: (s) => s, history: 'push' });
view.onChange((next, prev) => {
  if (next.style !== prev.style) map.style.setPredefinedStyle(next.style);
  if (next.palette !== prev.palette) map.updateColorMap('neighborhoods', { colorMap: { interpolator: next.palette === 'reds' ? ColorMapInterpolator.SEQ_REDS : ColorMapInterpolator.SEQ_BLUES } });
  map.draw();
});`;
        case 'UI02': return `const selection = linked<number[]>({ initial: [] });
selection.connect('map', (ids) => map.setSelection('neighborhoods', ids), { replay: false });
selection.connect('plot', (ids) => plot.setSelection(ids), { replay: false });

map.events.on(MapEvent.CLICK, ({ kind, selection: ids }) => { if (kind === 'feature') selection.publish(ids, 'map'); });
plot.events.on(PlotEvent.BRUSH, ({ selection: ids }) => selection.publish(ids, 'plot'));`;
        case 'UI03': return `const query = new Latest();
const banner = progressBanner({ onCancel: () => { query.cancel(); banner.hide(); } });

plot.events.on(PlotEvent.BRUSH_X, async (e) => {
  if (e.phase !== 'end') return;
  const current = query.start();
  banner.show('Querying neighborhoods…');
  try {
    const result = await runSlowQuery(e.selection, current.signal);
    if (current()) map.setSelection('neighborhoods', [...e.selection]);
  } finally {
    if (current()) banner.hide();
  }
});`;
        case 'UI04': return `const layout = floatingLayout();
layout.slots.topLeft.append(bar({ brand: { title: 'Manhattan Inspector' } }).element);
layout.slots.topCenter.append(guideBar({ defaultText: 'Double-click any neighborhood to inspect it.' }).element);

const inspector = drawer({ title: 'Selected neighborhoods', side: 'right', open: false, bottomClearancePx: 120 });
const kpis = kpiGrid();
inspector.body.append(kpis.element);
layout.element.append(inspector.element);`;
        case 'UI05': return `const workspace = gridLayout({
  columns: 'minmax(0, 1.1fr) minmax(320px, 1fr)',
  areas: ['map monitor'],
  slots: ['map', 'monitor'] as const,
});
const mapCard = panel({ title: 'Manhattan map', flush: true });
const monitorCard = panel({ title: 'Linked charts' });
const chartTabs = tabs(uiState, 'chart', { label: 'Chart views', text: (k) => k });
monitorCard.body.append(chartTabs.element);
workspace.slots.map.append(mapCard.element);
workspace.slots.monitor.append(monitorCard.element);`;
        case 'UI06': return `const layout = gridLayout({
  columns: ['1.2fr', '1fr'],
  rows: ['1.35fr', '1fr'],
  areas: ['map scatter', 'map histogram'],
  slots: ['map', 'scatter', 'histogram'] as const,
});
layout.slots.map.append(mapCard.element);
layout.slots.scatter.append(scatterCard.element);
layout.slots.histogram.append(histCard.element);`;
        case 'UI07': return `const layout = floatingLayout();
const actions = bar({ items: [displayBtn] });
actions.addSeparator();
actions.append(summaryBtn);
layout.slots.topRight.append(actions.element);

const pop = popover({ anchor: displayBtn, title: 'Display options', placement: 'bottom-end' });
pop.body.append(styleControl.element, opacityControl.element);

const dlg = modal({ title: 'Scene summary', subtitle: 'Manhattan neighborhoods' });
layout.element.append(pop.element, dlg.element);`;
        case 'UI08': return `const view = choices({ cam: cameraParam(), brushed: brushFeatureIds, box: numbers(4, { digits: 8 }), hideLayer: flag() });
bindUrl(view, { part: 'hash' });

map.events.on(MapEvent.CAMERA, (e) => {
  if (e.phase === 'end' && e.source === 'pointer') {
    view.set('cam', readCameraPose(map), { history: 'replace', source: 'map' });
  }
});
scatter.events.on(PlotEvent.BRUSH, (e) => {
  if (e.phase !== 'end') return;
  const { x, y } = e.extent?.normalized ?? {};
  view.update({
    brushed: e.extent ? e.selection : null,
    box: x && y ? [x[0], y[0], x[1], y[1]] : null,
  }, { history: 'push', source: 'plot' });
});`;
        default: throw new Error(`Missing code excerpt for ${id}`);
    }
}
