import { csvParse } from 'd3-dsv';
import { exampleVariant, onExampleDispose, runExample } from '../example';
import { AutkDb } from '@urban-toolkit/autk-db';
import { duckdbBundles } from 'virtual:autark-db-assets';
import { AutkMap, MapEvent } from '@urban-toolkit/autk-map';
import { AutkPlot, PlotEvent } from '@urban-toolkit/autk-plot';

const BASE_URL = import.meta.env.BASE_URL;
const db = new AutkDb();
window.addEventListener('pagehide', () => { void db.destroy(); }, { once: true });
const joined = new Set<string>();
let reports: string[][] | undefined;

async function main(): Promise<void> {
    const layer = exampleVariant('Group noise reports by', { neighborhoods: 'Neighborhoods', roads: 'Roads' });
    const roads = layer === 'roads';
    if (!reports) {
        await db.init({ duckdbBundles });
        const response = await fetch(`${BASE_URL}data/noise_manhattan_clean.csv`);
        if (!response.ok) throw new Error(`Unable to load Manhattan noise reports (${response.status}).`);
        // Keep the New York calendar day before Plot groups events in UTC.
        reports = csvParse(await response.text()).map(({ key, latitude, longitude, date }) => {
            const [month, day, year] = date.slice(0, 10).split('/');
            return [key, latitude, longitude, [year, month, day].join('-')];
        });
    }
    // The first spatial table sets the workspace extent. Loading reports first
    // would exclude a West Thames Street segment near the westernmost reports.
    await db.setWorkspace(layer);
    if (!joined.has(layer)) {
        await db.loadGeojson({ geojsonFileUrl: `${BASE_URL}data/${roads ? 'mnt_roads' : 'mnt_neighs'}.geojson`,
            outputTableName: layer, sourceCrs: 'EPSG:4326' });
        await db.loadCsv({ csvObject: [['key', 'latitude', 'longitude', 'date'], ...reports], outputTableName: 'noise',
            geometryColumns: { latColumnName: 'latitude', longColumnName: 'longitude' }, sourceCrs: 'EPSG:4326' });
        // Counts color the map; the matched dates feed the chart.
        await db.spatialQuery({
            tableRootName: layer, tableJoinName: 'noise',
            ...(roads ? { near: { distance: 200, useCentroid: false } } : {}),
            groupBy: [{ column: 'key', aggregateFn: 'count' }, { column: 'date', aggregateFn: 'collect' }],
        });
        joined.add(layer);
    }
    const collection = await db.getLayer(layer);

    const map = new AutkMap(document.querySelector<HTMLCanvasElement>('canvas')!);
    await map.init();
    onExampleDispose(() => map.destroy());
    map.loadCollection(layer, { collection, ...(roads ? { type: 'roads' } : {}) });
    const widths = map.layerManager.searchByLayerId(layer)?.layerRenderInfo.polylinesWidthByComponent;
    map.updateRenderInfo(layer, { isClick: true, ...(widths ? { polylinesWidthByComponent: widths.map(width => width * 2.5) } : {}) });
    map.updateThematic(layer, { collection, property: 'properties.sjoin.count.noise' });
    map.setView({ center: { latitude: 40.724, longitude: -73.998 }, zoom: 13.6 });
    map.draw();

    const body = document.querySelector<HTMLElement>('#plotBody')!;
    const plot = new AutkPlot(body, {
        type: 'linechart',
        collection,
        attributes: { axis: ['sjoin.collect.noise', '@transform'] },
        labels: { title: roads ? 'Noise reports near roads' : 'Noise reports by neighborhood',
            axis: ['Date (New York)', roads ? 'Road–report matches' : 'Neighborhood–report matches'] },
        transform: { preset: 'binning-events', options: { timestamp: 'date', resolution: 'day', reducer: 'count' } },
        width: 'auto',
        events: [PlotEvent.BRUSH_X, PlotEvent.HOVER],
    });
    onExampleDispose(() => plot.destroy());

    map.updateRenderInfo(layer, { isHover: true });
    map.events.on(MapEvent.CLICK, ({ kind, selection }) => { if (kind === 'feature') plot.setSelection(selection); });
    map.events.on(MapEvent.HOVER, ({ kind, selection, source }) => {
        if (kind !== 'feature') return;
        if (source === 'pointer') plot.setHover(selection);
    });
    plot.events.on(PlotEvent.BRUSH_X, ({ selection }) => map.setSelection(layer, selection));
    plot.events.on(PlotEvent.HOVER, ({ selection }) => map.setHover(layer, selection));
    document.querySelector('#join-description')!.textContent = roads
        ? 'Each report counts for every road within 200 projected meters.'
        : 'Reports match neighborhood boundaries by location.';
}
void runExample(main);
