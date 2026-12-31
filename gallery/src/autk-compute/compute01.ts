import { ComputeGpgpu } from '@urban-toolkit/autk-compute';
import { AutkDb } from '@urban-toolkit/autk-db';
import { AutkMap } from '@urban-toolkit/autk-map';
import type { FeatureCollection } from 'geojson';
import { duckdbBundles } from 'virtual:autark-db-assets';
import { exampleVariant, onExampleDispose, runExample } from '../example';
import { COMPACTNESS_WGSL, ROAD_LENGTH_WGSL } from './attribute-kernels';

// Center the projection on the extract so short edges survive conversion to GPU float32 coordinates.
const roadCrs = '+proj=tmerc +lat_0=40.707 +lon_0=-74.011 +k=1 +x_0=0 +y_0=0 +datum=WGS84 +units=m +no_defs';

async function showRoads(map: AutkMap): Promise<void> {
    const db = new AutkDb();
    try {
        await db.init({ duckdbBundles });
        await db.setWorkspace('downtown', { crs: roadCrs, precisionGrid: 0.01 });
        await db.loadOsm({
            pbfFileUrl: `${import.meta.env.BASE_URL}data/lower_mnt.osm.pbf`,
            queryArea: { bbox: [-74.019, 40.700, -74.003, 40.714] },
            autoLoadLayers: { layers: ['surface', 'parks', 'water', 'roads'] },
        });

        map.ui.setAttribution([{ text: '© OpenStreetMap contributors', url: 'https://www.openstreetmap.org/copyright' }]);
        const layer = 'Road length (projected m)';
        for (const { name, type } of db.getLayersMetadata()) {
            const collection = await db.getLayer(name);
            if (type !== 'roads') {
                map.loadCollection(name, { collection, type });
                continue;
            }
            const result = await new ComputeGpgpu().run({
                collection, variableMapping: { road: 'geometry' },
                wgslBody: ROAD_LENGTH_WGSL, resultField: 'lengthMeters',
            });
            map.loadCollection(layer, { collection: result, type });
            map.updateThematic(layer, { collection: result, property: 'properties.compute.lengthMeters' });
            map.updateRenderInfo(layer, { isColorMap: true });
        }
    } finally {
        await db.destroy();
    }
}

async function showNeighborhoods(map: AutkMap): Promise<void> {
    const response = await fetch(`${import.meta.env.BASE_URL}data/mnt_neighs.geojson`);
    if (!response.ok) throw new Error(`Unable to load Manhattan neighborhoods (HTTP ${response.status}).`);
    const collection: FeatureCollection = await response.json();
    const result = await new ComputeGpgpu().run({
        collection, variableMapping: { area: 'shape_area', perimeter: 'shape_leng' },
        wgslBody: COMPACTNESS_WGSL, resultField: 'compactness',
    });
    map.ui.setAttribution([{
        text: 'NYC Planning · NTA 2020',
        url: 'https://s-media.nyc.gov/agencies/dcp/assets/files/pdf/data-tools/bytes/nynta2020_metadata.pdf',
    }]);
    const layer = 'Neighborhood compactness';
    map.loadCollection(layer, { collection: result, sourceCrs: 'EPSG:4326' });
    map.updateThematic(layer, { collection: result, property: 'properties.compute.compactness' });
    map.updateRenderInfo(layer, { isColorMap: true });
}

async function main(): Promise<void> {
    const input = exampleVariant('Input', { polygons: 'Neighborhood compactness', roads: 'Road lengths' });
    const map = new AutkMap(document.querySelector('canvas')!, input === 'roads' ? { crs: roadCrs } : {});
    onExampleDispose(() => map.destroy());
    await map.init();
    if (input === 'roads') await showRoads(map);
    else await showNeighborhoods(map);
    map.fitBounds();
    map.draw();
}

void runExample(main);
