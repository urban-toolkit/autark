import { uiExcerpt } from './src/autk-ui/example-source';
import { computeExcerpt } from './src/autk-compute/lessons';
import { ROAD_LENGTH_WGSL } from './src/autk-map/road-length';

/** The exact API calls for each feature; the runnable program is under "Minimal runnable example". */
export function exampleCode(id: string, state: Record<string, string>): string {
    const provider = state['source-select'] || 'osmLight';
    const variant = state.variant;
    const lesson = uiExcerpt(id) ?? computeExcerpt(id);
    if (lesson) return lesson;
    switch (id) {
        case 'D01': {
            const [layer, type, style] = variant === 'lines'
                ? ['neighborhood-boundaries', ", type: 'polylines'", "map.updateRenderInfo('neighborhood-boundaries', { polylinesWidth: 120 });\n"]
                : variant === 'points'
                    ? ['neighborhood-centers', ", type: 'points'", "map.updateRenderInfo('neighborhood-centers', { pointSize: 160 });\n"]
                    : ['neighborhoods', '', ''];
            return `map.loadCollection('${layer}', { collection${type} });\n${style}`;
        }
        case 'D02': return `const map = new AutkMap(canvas, { crs: '${state.crs || 'EPSG:3395'}' });
map.loadCollection('community-areas', {
  collection,              // longitude/latitude
  sourceCrs: 'EPSG:4326',  // projected into the workspace CRS
});`;
        case 'D03': {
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
        case 'D04': return `const wkt = { wktColumnName: 'wkt' };
await db.loadCsv({ csvFileUrl: '/data/london-boroughs.csv',
  outputTableName: 'boroughs', geometryColumns: wkt });
await db.loadJson({ jsonFileUrl: '/data/london-tube-lines.json',
  outputTableName: 'tube_lines', geometryColumns: wkt });
await db.loadCsv({ csvFileUrl: '/data/london-tube-entrances.csv',
  outputTableName: 'tube_entrances',
  geometryColumns: { latColumnName: 'lat', longColumnName: 'lon' } });`;
        case 'D07': {
            const roles = ['roads', 'buildings', 'points'].filter(type => !variant || variant === 'all' || variant === type);
            return `const collection = await db.getLayer('district');
for (const type of ${JSON.stringify(roles)} as const) {
  map.loadCollection(type, { collection, type });
${roles.includes('points') ? "  if (type === 'points') map.updateRenderInfo(type, { pointSize: 4 });" : ''}
}`;
        }
        case 'D06': return `await db.loadOsm({
  pbfFileUrl: '/data/monaco.osm.pbf',
  queryArea: ${variant === 'place' || variant === 'tags' ? "{ geocodeArea: 'Monaco', areas: ['Monaco'] }" : '{ bbox: [7.405, 43.720, 7.445, 43.7525] }'},${variant === 'tags' ? "\n  tagSets: [{ name: 'cafes', type: 'points', tags: [{ key: 'amenity', value: 'cafe' }] }]," : ''}
  autoLoadLayers: { layers: ${variant === 'tags' ? "['surface', 'parks', 'water', 'roads']" : "['surface', 'parks', 'water', 'roads', 'buildings']"} },
});`;
        case 'I01': return `map.updateRenderInfo('table_osm_buildings', { isClick: true });
map.events.on(MapEvent.CLICK, ({ kind, selection, layerId }) => {
  if (kind !== 'feature') return;
  if (layerId !== 'table_osm_buildings') return;
  const picked = getFeatures(buildings, selection);
  console.log(picked.length, 'buildings selected');
});`;
        case 'I02': return `const hidden = new Set<number>();
map.events.on(MapEvent.CLICK, ({ kind, selection }) => {
  if (kind !== 'feature') return;
  for (const id of selection) hidden.add(id);
  map.setSkipped('table_osm_buildings', [...hidden]);
});
map.setSkipped('table_osm_buildings', []); // restore all`;
        case 'I03': return `// Reset the camera on every frame; eye and lookAt move along the path.
const step = () => {
  map.camera.resetCamera([0, 0, 1], lookAt, eye);
  map.requestRender();
  requestAnimationFrame(step);
};
requestAnimationFrame(step);`;
        case 'I04': return `map.updateRenderInfo('land_cover', { isLens: true }); // drawn in the lens alone
map.setLens(reprojectBounds([-9.215, 38.698, -9.125, 38.745], 'EPSG:4326', map.workspaceCrs));`;
        case 'S01': return variant === 'category'
            ? `// Explicit color per category, in domain order.
map.updateColorMap('ortsteile', { colorMap: {
  interpolator: ColorMapInterpolator.CAT_PAIRED,
  domainSpec: { type: ColorMapDomainStrategy.USER, params: bezirke },
} });
map.updateThematic('ortsteile', { collection: ortsteile, property: 'properties.bezirk' });
map.updateRenderInfo('ortsteile', { isColorMap: true });`
            : `map.updateColorMap('ortsteile', { colorMap: {
  interpolator: ColorMapInterpolator.${variant === 'diverging' ? 'DIV_RED_BLUE' : 'SEQ_BLUES'},
  domainSpec: { type: ColorMapDomainStrategy.PERCENTILE },
} });
map.updateThematic('ortsteile', { collection: ortsteile, property: 'properties.area_km2' });
map.updateRenderInfo('ortsteile', { isColorMap: true });`;
        case 'S03': return `// Before init(): the style applies to every layer loaded after it.
map.style.setPredefinedStyle('${variant || 'google'}');`;
        case 'S04': return `map.updateRenderInfo('table_osm_buildings', { opacity: ${state.opacity || '0.75'} });
map.updateRenderInfo('salzburg-districts', {
  opacity: ${state['district-opacity'] || '0.30'},
  showBorders: ${state['show-borders'] !== 'false'},
});`;
        case 'B05':
        case 'B06': return `map.loadTiles('image', { source, pickZoom: ${id === 'B05' ? 15 : 10} });
map.updateRenderInfo('image', { isClick: true, isHover: true });
map.events.on(MapEvent.CLICK, event => {
  if (event.kind === 'tile') console.log(event.selection.size, event.hit);
});`;
        case 'B04': return `const source = await createCogTileSource({ url: '/data/rgb-imagery.tif', attribution: 'Autark sample' });
map.loadTiles('image', { source });
map.updateColorMap('image', { colorMap: {
  interpolator: ColorMapInterpolator.${state['tile-palette'] === 'magma' ? 'SEQ_MAGMA' : 'SEQ_VIRIDIS'},
  domainSpec: { type: ColorMapDomainStrategy.USER, params: [0, 255] },
} });
map.updateRasterBand('image', { band: ${state['tile-band'] || '0'} });`;
        case 'B01': return `map.loadTiles('imagery', { source: TILE_SOURCES.${provider} });
map.updateRenderInfo('imagery', { isSkip: ${state['show-tiles'] === 'false'} });`;
        case 'B02': return `map.loadTiles('imagery', { source: TILE_SOURCES.osmLight });
map.loadCollection('table_osm_surface', { collection, type: 'polygons' });
// An opaque surface would cover the imagery beneath the vectors.
map.updateRenderInfo('table_osm_surface', { isSkip: true });`;
        case 'B03': return variant === 'rgb'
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
        case 'T01': return `map.loadTerrain({ source: TERRAIN_TILE_SOURCES.awsTerrarium });`;
        case 'T02': return `map.setView({ center: { latitude: -22.9, longitude: -43.1 }, zoom: 13 });
map.loadTiles('imagery', { source: TILE_SOURCES.${provider} });
map.loadTerrain({ source: TERRAIN_TILE_SOURCES.awsTerrarium });`;
        case 'T03': return `map.loadTiles('imagery', { source: TILE_SOURCES.osmLight });
map.updateRenderInfo('table_osm_surface', { isSkip: true });
map.loadTerrain({ source: TERRAIN_TILE_SOURCES.awsTerrarium });`;
        case 'T04': return `await db.loadGeoTiff({ geotiffFileUrl: '/data/niteroi-elevation.tif',
  sourceCrs: 'EPSG:3395', outputTableName: 'elevation' });
map.loadTerrain({ source: { collection: await db.getRaster('elevation'), property: 'band_1' } });`;
        case 'P10': return `const timeline = new AutkPlot(timelineHost, {
  type: 'linechart', collection,
  attributes: { axis: ['hourly'], series: 'group' },
  transform: { preset: 'reduce-series', options: { reducer: 'sum' } },
  scales: { x: { domain: hours } },
  events: [PlotEvent.CLICK, PlotEvent.BRUSH_X],
});
timeline.setAnnotations([
  { id: 'overnight', type: 'band', x: [hours[0], hours[5]], label: 'Overnight' },
  { id: 'mean', type: 'line', y: 'mean', label: 'Mean hourly rate' },
  { id: 'peak', type: 'point', series: 'Weekends', x: hours[peak], label: 'Weekend peak' },
]);
// The hexbin and line chart share the autkId of each report.
for (const event of [PlotEvent.CLICK, PlotEvent.BRUSH_X] as const) {
  timeline.events.on(event, ({ selection, shares }) => locations.setSelection(selection, shares));
}
locations.events.on(PlotEvent.CLICK, ({ selection, shares }) => timeline.setSelection(selection, shares));`;
        case 'P11': return `const points = profile(trips);
const timeline = new AutkPlot(timelineHost, {
  type: 'linechart', collection: points,
  attributes: { axis: ['series'], series: 'airport' },
  transform: { preset: 'reduce-series' },
  scales: { x: { domain: hourBuckets } },
  events: [PlotEvent.CLICK, PlotEvent.BRUSH_X],
});
// A point identifies one airport and hour; an X brush compares both airports.
timeline.events.on(PlotEvent.CLICK, ({ selection, shares }) => {
  const selected = new Map<string, Set<number>>();
  for (const id of selection) {
    const point = getFeature(points, id);
    if (!point) continue;
    const hour = hours.indexOf(point.properties.hour);
    for (const { id: airport } of shares?.[id]?.series ?? []) {
      const set = selected.get(airport) ?? new Set<number>();
      set.add(hour);
      selected.set(airport, set);
    }
  }
  showHours(selection.length ? selected : null);
});
timeline.events.on(PlotEvent.BRUSH_X, ({ extent }) => {
  const x = extent?.data?.x;
  const selected = x?.kind === 'categorical' ? new Set(x.keys.map(key => hourBuckets.indexOf(key))) : null;
  showHours(selected && new Map(groups.map(id => [id, selected])));
});`;
        case 'P13': return `const plot = new AutkPlot(host, {
  ...config, collection, width: 'auto', touchMode: 'scroll', preserveBrushOnResize: 'data',
});
view.onChange(({ mode }) => plot.setTouchMode(mode));`;
        case 'P12': return `// Use the same numeric domains in both cohorts for a fair comparison.
const weekday = new AutkPlot(weekdayHost, {
  type: 'scatterplot', collection: weekdayTrips, scales: bounds,
  attributes: { axis: ['minutes', 'fare'] }, events: [PlotEvent.BRUSH],
});
weekday.setAnnotations([
  { id: 'fit', type: 'line', fit: 'linear', label: 'Fit' },
  { id: 'centroid', type: 'point', x: 'mean', y: 'mean', label: 'Centroid' },
]);
// Reuse the same trip features in the histogram so all three plots share autkIds.
for (const scatter of [weekday, weekend]) {
  scatter.events.on(PlotEvent.BRUSH, ({ selection }) => hourly.setSelection(selection));
}
hourly.events.on(PlotEvent.CLICK, ({ selection, shares }) => {
  weekday.setSelection(selection, shares);
  weekend.setSelection(selection, shares);
});`;
        case 'P01': return plot('barchart', "{ axis: ['ntaname', 'shape_area'] }", 'CLICK');
        case 'P02': return plot('scatterplot', "{ axis: ['shape_area', 'shape_leng'] }", 'BRUSH');
        case 'P03': return plot('barchart', "{ axis: ['shape_area', '@transform'] }", 'BRUSH_X', "{ preset: 'binning-1d', options: { bins: 10 } }");
        case 'P04': return plot('heatmatrix', "{ axis: ['shape_area', 'shape_leng'], color: '@transform' }", 'CLICK', "{ preset: 'binning-2d' }");
        case 'P05': return plot('table', "{ axis: ['ntaname', 'shape_area', 'shape_leng'] }", 'CLICK', "{ preset: 'sort', options: { direction: 'asc' } }");
        case 'P06': return plot('parallel-coordinates', "{ axis: ['shape_area', 'shape_leng', 'cdta2020'] }", 'BRUSH_Y');
        case 'P07': return plot('linechart', "{ axis: ['sjoin.collect.noise', '@transform'] }", 'BRUSH_X',
            "{ preset: 'binning-events', options: { timestamp: 'date', resolution: 'day', reducer: 'count' } }", variant === 'roads' ? 'roads' : 'neighborhoods');
        case 'P08': return plot('boxplot', "{ axis: ['cdta2020', 'shape_area', '@transform'] }", 'CLICK', "{ preset: 'box-stats' }");
        case 'P09': return `const scatter = new AutkPlot(document.querySelector('#plotScatter')!, {
  type: 'scatterplot', collection, attributes: { axis: ['shape_area', 'shape_leng'] },
  events: [PlotEvent.BRUSH],
});
const histogram = new AutkPlot(document.querySelector('#plotHistogram')!, {
  type: 'barchart', collection, attributes: { axis: ['shape_area', '@transform'] },
  transform: { preset: 'binning-1d', options: { bins: 10 } },
  events: [PlotEvent.CLICK],
});

scatter.events.on(PlotEvent.BRUSH, ({ selection }) => {
  map.setSelection('neighborhoods', selection);
  histogram.setSelection(selection);
});`;
        case 'A01': return `await db.spatialQuery({
  tableRootName: 'neighborhoods',
  tableJoinName: 'noise',
  groupBy: [{ column: 'Unique Key', aggregateFn: 'count' }],
});
map.updateThematic('neighborhoods', {
  collection: await db.getLayer('neighborhoods'),
  property: 'properties.sjoin.count.noise',
});
map.updateRenderInfo('neighborhoods', { isColorMap: true });`;
        case 'A02': return `const groupBy = [{ column: 'Unique Key', aggregateFn: 'count' }];
for (const table of ['noise', 'parking']) {
  await db.spatialQuery({ tableRootName: 'neighborhoods', tableJoinName: table, groupBy });
}
// Both counts are available on the same neighborhood collection.
const neighborhoods = await db.getLayer('neighborhoods');
const complaint = document.querySelector<HTMLSelectElement>('#select')!;
const updateThematic = () => map.updateThematic('neighborhoods', {
  collection: neighborhoods,
  property: \`properties.sjoin.count.\${complaint.value}\`,
});
updateThematic();
map.updateRenderInfo('neighborhoods', { isColorMap: true });
complaint.addEventListener('change', updateThematic);`;
        case 'A03': return `const target = ${variant === 'buildings' ? "'table_osm_buildings'" : "'table_osm_roads'"};
await db.spatialQuery({
  tableRootName: target,
  tableJoinName: 'noise',
  near: { distance: 200, useCentroid: ${state.measure !== 'geometry'} },
  groupBy: [{ column: 'key', aggregateFn: 'count' }],
});`;
        case 'A04': {
            const cells = variant === 'veryFine' ? 240 : variant === 'fine' ? 120 : 60;
            return `await db.buildHeatmap({
  tableJoinName: 'noise',
  near: { distance: ${Number(state.radius ?? 200)} },
  outputTableName: 'heatmap',
  grid: { rows: ${cells}, columns: ${cells} },
  smoothingSigma: ${Number(state.sigma ?? 2)},
  groupBy: [{ column: 'key', aggregateFn: 'count' }],
});
map.loadCollection('heatmap', {
  collection: await db.getRaster('heatmap'), type: 'raster', property: 'band_1',
});
map.updateRenderInfo('heatmap', { opacity: 0.5, isColorMap: true });`;
        }
        case 'A05': return `const layer = ${variant === 'roads' ? "'table_osm_roads'" : "'neighborhoods'"};
const result = await new ComputeGpgpu().run({
  collection: await db.getLayer(layer),
  variableMapping: ${variant === 'roads' ? "{ road: 'geometry' }" : "{ x: 'shape_area', y: 'shape_leng' }"},
  resultField: 'result',
  wgslBody: ${variant === 'roads' ? `\`\n${ROAD_LENGTH_WGSL}\n\`` : "'return (4 * 3.1415927 * x) / (y * y);'"},
});
map.updateThematic(layer, { collection: result, property: 'properties.compute.result' });
map.updateRenderInfo(layer, { isColorMap: true });`;
        case 'A06': return `const result = await new ComputeRender().run({
  layers: [{ id: 'table_osm_buildings', collection: buildings, type: 'buildings' }],
  viewpoints: { collection: roads, sampling: { directions: 1 } },
  aggregation: { type: 'classes', includeBackground: true, backgroundLayerType: 'sky' },
});
// Each road viewpoint gets a share of sky in properties.compute.render.classes.sky.
map.updateThematic('table_osm_roads', {
  collection: result, property: 'properties.compute.render.classes.sky',
});`;
        case 'A07': return `const result = await new ComputeRender().run({
  layers: [
    { id: 'table_osm_parks', collection: parks, type: 'parks' },
    { id: 'table_osm_water', collection: water, type: 'water' },
  ],
  // One viewpoint per window of the picked building.
  viewpoints: { collection: picked, strategy: { type: 'building-windows', floors: 3 } },
  aggregation: { type: 'classes', includeBackground: true, backgroundLayerType: 'sky' },
  tileSize: 32,
});`;
        case 'A08': return `const result = await new ComputeRender().run({
  layers: [{
    id: 'table_osm_buildings',
    collection: scene,
    type: 'buildings',
    objectIdProperty: '_renderObjectId',
  }],
  viewpoints: { collection: picked, sampling: { directions: 36 } },
  aggregation: { type: 'objects' },
  tileSize: 64,
});
// Each viewpoint reports every sampled building under compute.render.objects.
const objects = result.features[0].properties?.compute?.render?.objects ?? {};`;
        case 'A09': return `const clauses = selections
    .filter(selection => selection.flows.length > 0)
    .map(selection => selectionSql(selection, trips, { flow: ['pickup', 'dropoff'] }));`;
        case 'U01': return `const view = choices({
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
        case 'U02': return `const selection = linked<number[]>({ initial: [] });
selection.connect('map', (ids) => map.setSelection('neighborhoods', ids), { replay: false });
selection.connect('plot', (ids) => plot.setSelection(ids), { replay: false });

map.events.on(MapEvent.CLICK, ({ kind, selection: ids }) => { if (kind === 'feature') selection.publish(ids, 'map'); });
plot.events.on(PlotEvent.BRUSH, ({ selection: ids }) => selection.publish(ids, 'plot'));`;
        case 'U03': return `const query = new Latest();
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
        case 'U04': return `const layout = floatingLayout();
layout.slots.topLeft.append(bar({ brand: { title: 'Manhattan Inspector' } }).element);
layout.slots.topCenter.append(guideBar({ defaultText: 'Double-click any neighborhood to inspect it.' }).element);

const inspector = drawer({ title: 'Selected neighborhoods', side: 'right', open: false, bottomClearancePx: 120 });
const kpis = kpiGrid();
inspector.body.append(kpis.element);
layout.element.append(inspector.element);`;
        case 'U05': return `const workspace = gridLayout({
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
        case 'U06': return `const layout = gridLayout({
  columns: ['1.2fr', '1fr'],
  rows: ['1.35fr', '1fr'],
  areas: ['map scatter', 'map histogram'],
  slots: ['map', 'scatter', 'histogram'] as const,
});
layout.slots.map.append(mapCard.element);
layout.slots.scatter.append(scatterCard.element);
layout.slots.histogram.append(histCard.element);`;
        case 'U07': return `const layout = floatingLayout();
const actions = bar({ items: [displayBtn] });
actions.addSeparator();
actions.append(summaryBtn);
layout.slots.topRight.append(actions.element);

const pop = popover({ anchor: displayBtn, title: 'Display options', placement: 'bottom-end' });
pop.body.append(styleControl.element, opacityControl.element);

const dlg = modal({ title: 'Scene summary', subtitle: 'Manhattan neighborhoods' });
layout.element.append(pop.element, dlg.element);`;
        case 'U08': return `const view = choices({ cam: cameraParam(), brushed: brushFeatureIds, box: numbers(4, { digits: 8 }), hideLayer: flag() });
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

function plot(type: string, attributes: string, event: string, transform?: string, layer = 'neighborhoods'): string {
    const brush = event !== 'CLICK';
    const events = (brush ? [event, 'HOVER'] : ['CLICK', 'HOVER']).map(name => `PlotEvent.${name}`).join(', ');
    const selectionLink = brush
        ? `plot.events.on(PlotEvent.${event}, ({ selection }) => map.setSelection('${layer}', selection));`
        : `plot.events.on(PlotEvent.CLICK, ({ selection }) => map.setSelection('${layer}', selection));`;
    return `const plot = new AutkPlot(document.querySelector('#plotBody')!, {
  type: '${type}',
  collection,
  attributes: ${attributes},${transform ? `\n  transform: ${transform},` : ''}
  events: [${events}],
});

map.updateRenderInfo('neighborhoods', { isHover: true });
map.events.on(MapEvent.CLICK, ({ kind, selection }) => { if (kind === 'feature') plot.setSelection(selection); });
map.events.on(MapEvent.HOVER, ({ kind, selection, source }) => {
  if (kind !== 'feature') return;
  if (source === 'pointer') plot.setHover(selection);
});
${selectionLink}
plot.events.on(PlotEvent.HOVER, ({ selection }) => map.setHover('${layer}', selection));`;
}
