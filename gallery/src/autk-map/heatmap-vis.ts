import { runExample, exampleVariant, onExampleDispose } from '../example';
import { AutkDb } from '@urban-toolkit/autk-db';
import { duckdbBundles } from 'virtual:autark-db-assets';
import { AutkMap } from '@urban-toolkit/autk-map';

const BASE_URL = (import.meta as any).env.BASE_URL;

async function main(): Promise<void> {
    const db = new AutkDb();
    onExampleDispose(() => { void db.destroy(); });
    await db.init({ duckdbBundles });
    await db.loadOsm({
        pbfFileUrl: `${BASE_URL}data/lower_mnt.osm.pbf`,
        queryArea: { bbox: [-74.019, 40.700, -74.003, 40.714] },
        autoLoadLayers: { layers: ['surface', 'parks', 'water', 'roads'] },
    });
    await db.loadCsv({
        csvFileUrl: `${BASE_URL}data/noise_manhattan_clean.csv`,
        outputTableName: 'noise',
        geometryColumns: { latColumnName: 'latitude', longColumnName: 'longitude' },
        sourceCrs: 'EPSG:4326',
    });

    const map = new AutkMap(document.querySelector<HTMLCanvasElement>('canvas')!);
    onExampleDispose(() => map.destroy());
    await map.init();
    for (const layer of db.getLayersMetadata()) {
        map.loadCollection(layer.name, { collection: await db.getLayer(layer.name), type: layer.type });
    }
    map.updateRenderInfo('noise', { pointSize: 12, color: { r: 46, g: 65, b: 116, alpha: 1 } });

    let resolution = exampleVariant('Grid resolution', {
        standard: '60 × 60', fine: '120 × 120', veryFine: '240 × 240',
    }, 'variant', value => {
        resolution = value;
        return runExample(updateHeatmap);
    });
    let radius = exampleVariant('Search radius', {
        100: '100 m', 200: '200 m', 400: '400 m',
    }, 'radius', value => {
        radius = value;
        return runExample(updateHeatmap);
    }, '200');
    let sigma = exampleVariant('Smoothing (σ)', {
        0: 'None', 1: '1 cell', 2: '2 cells', 4: '4 cells',
    }, 'sigma', value => {
        sigma = value;
        return runExample(updateHeatmap);
    }, '2');

    async function updateHeatmap(): Promise<void> {
        const cells = resolution === 'veryFine' ? 240 : resolution === 'fine' ? 120 : 60;
        if (db.getRastersMetadata().some(layer => layer.name === 'heatmap')) {
            await db.removeLayer('heatmap');
        }
        await db.buildHeatmap({
            tableJoinName: 'noise',
            near: { distance: Number(radius) },
            outputTableName: 'heatmap',
            grid: { rows: cells, columns: cells },
            smoothingSigma: Number(sigma),
            groupBy: [{ column: 'key', aggregateFn: 'count' }],
        });
        const collection = await db.getRaster('heatmap');
        // A new grid can have different dimensions, so replace only the raster layer.
        map.removeLayer('heatmap');
        map.loadCollection('heatmap', { collection, type: 'raster', property: 'band_1' });
        map.updateRenderInfo('heatmap', { opacity: 0.5, isColorMap: true });
    }

    await updateHeatmap();
    map.fitBounds();
    map.draw();
}
void runExample(main);
