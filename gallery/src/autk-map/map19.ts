import { ColorMapDomainStrategy, ColorMapInterpolator, lonLatToCrs, reprojectBounds, type Ring } from '@urban-toolkit/autk-core';
import { AutkDb } from '@urban-toolkit/autk-db';
import { AutkMap, RegionDrawer, RegionDrawerEvent } from '@urban-toolkit/autk-map';
import { duckdbBundles } from 'virtual:autark-db-assets';
import { CORINE_PALETTE } from '../autk-db/corine-palette';
import { onExampleDispose, runExample } from '../example';
import { rasterOpacity, resetLenses } from './lens-example';

void runExample(async () => {
    const crs = 'EPSG:32629';
    const db = new AutkDb();
    onExampleDispose(() => { void db.destroy(); });
    await db.init({ duckdbBundles });
    await db.setWorkspace('lisbon', { crs, precisionGrid: 0.01 });
    const data = import.meta.env.BASE_URL + 'data/';
    await db.loadOsm({
        pbfFileUrl: data + 'lisbon-context.osm.pbf',
        queryArea: { bbox: [-9.240416615, 38.669583380, -9.039583283, 38.820416713] },
        autoLoadLayers: { layers: ['surface', 'parks', 'water', 'roads'] },
    });
    await db.loadGeoTiff({
        geotiffFileUrl: data + 'lisbon-population-2020.tif', sourceCrs: 'EPSG:4326', outputTableName: 'population',
    });
    await db.loadGeoTiff({
        geotiffFileUrl: data + 'lisbon-corine-2018-rgb.tif', sourceCrs: 'EPSG:4326', outputTableName: 'land_cover',
        resampleMethod: 'nearest',
    });

    const map = new AutkMap(document.querySelector('canvas')!, { crs, showUi: false });
    onExampleDispose(() => map.destroy());
    await map.init();
    const context = db.getLayersMetadata();
    for (const { name, type } of context) map.loadCollection(name, { type, collection: await db.getLayer(name) });
    map.loadCollection('population', { collection: await db.getRaster('population'), type: 'raster', property: 'band_1' });
    map.updateColorMap('population', { colorMap: {
        interpolator: ColorMapInterpolator.SEQ_YL_OR_RD,
        domainSpec: { type: ColorMapDomainStrategy.PERCENTILE, params: [0, 98] },
    } });
    map.updateRenderInfo('population', { isColorMap: true });
    map.loadCollection('land_cover', {
        collection: await db.getRaster('land_cover'), type: 'raster', property: ['band_1', 'band_2', 'band_3'],
    });
    map.updateColorMap('land_cover', { colorMap: CORINE_PALETTE });
    map.updateRenderInfo('land_cover', { isColorMap: true, lensId: 'area' });
    map.setLayerOrder([...context.map(layer => layer.name), 'population', 'land_cover']);
    map.fitBounds(reprojectBounds([-9.22, 38.693, -9.104, 38.772], 'EPSG:4326', crs));

    const drawer = new RegionDrawer(map, map.canvas.parentElement!);
    const shape = document.querySelector<HTMLSelectElement>('#shape')!;
    const draw = document.querySelector<HTMLButtonElement>('#draw')!;
    const help = document.querySelector('#map-help')!;
    const status = document.querySelector<HTMLOutputElement>('#lens-state')!;
    function polygon(ring: Ring) {
        const points = ring.map(([x, y]) => lonLatToCrs(crs, x, y));
        map.lenses.set('area', { shape: { type: 'polygon', geometry: { type: 'Polygon', coordinates: [points] } } });
    }
    function finishDrawing() {
        drawer.setTool('none');
        draw.textContent = 'Draw area';
        help.textContent = 'Drag a vertex or draw a new area.';
    }
    function choose() {
        finishDrawing();
        draw.hidden = shape.value !== 'polygon';
        if (shape.value === 'rectangle') {
            const bounds = reprojectBounds([-9.215, 38.71, -9.135, 38.752], 'EPSG:4326', crs);
            map.lenses.set('area', { shape: { type: 'rectangle', bounds } });
            help.textContent = 'Drag the frame or resize it from an edge.';
        } else if (shape.value === 'circle') {
            const center = lonLatToCrs(crs, -9.197, 38.732);
            map.lenses.set('area', { shape: { type: 'circle', center, radius: 1000 } });
            help.textContent = 'Drag the edge to change the radius.';
        } else {
            polygon([[-9.22, 38.72], [-9.2, 38.75], [-9.16, 38.74], [-9.17, 38.71], [-9.22, 38.72]]);
        }
    }
    draw.onclick = () => {
        if (drawer.tool === 'polygon') return finishDrawing();
        draw.textContent = 'Cancel';
        drawer.setTool('polygon');
        help.textContent = 'Click corners. Double-click to finish.';
    };
    drawer.events.on(RegionDrawerEvent.REGION, ({ ring }) => {
        finishDrawing();
        try { polygon(ring); } catch {
            status.value = 'Draw a closed area without crossing edges.';
        }
    });
    const escape = (event: KeyboardEvent) => {
        if (event.key === 'Escape' && drawer.tool === 'polygon') finishDrawing();
    };
    document.addEventListener('keydown', escape);
    onExampleDispose(() => document.removeEventListener('keydown', escape));
    shape.onchange = choose;
    shape.disabled = draw.disabled = false;
    onExampleDispose(() => { shape.onchange = draw.onclick = null; drawer.destroy(); });
    choose();
    const resetOpacity = rasterOpacity(map, ['population', 'land_cover']);
    resetLenses(map, () => {
        shape.value = 'rectangle';
        shape.dispatchEvent(new Event('change', { bubbles: true }));
        resetOpacity();
    });
});
