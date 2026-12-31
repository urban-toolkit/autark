import { ComputeRender } from '@urban-toolkit/autk-compute';
import { ColorMapDomainStrategy } from '@urban-toolkit/autk-core';
import { AutkDb, isVectorFeatureCollection } from '@urban-toolkit/autk-db';
import { AutkMap } from '@urban-toolkit/autk-map';
import { duckdbBundles } from 'virtual:autark-db-assets';
import { onExampleDispose, runExample } from '../example';

const crs = 'EPSG:32618'; // UTM zone 18N, in meters.

async function main(): Promise<void> {
    const map = new AutkMap(document.querySelector('canvas')!, { crs });
    onExampleDispose(() => map.destroy());
    await map.init();
    const db = new AutkDb();
    try {
        await db.init({ duckdbBundles });
        await db.setWorkspace('downtown', { crs, precisionGrid: 0.01 });
        await db.loadOsm({
            pbfFileUrl: `${import.meta.env.BASE_URL}data/lower_mnt.osm.pbf`,
            queryArea: { bbox: [-74.019, 40.700, -74.003, 40.714] },
            autoLoadLayers: { layers: ['surface', 'parks', 'water', 'roads', 'buildings'] },
        });

        const roads = await db.getLayer('table_osm_roads');
        const buildings = await db.getLayer('table_osm_buildings');
        if (!isVectorFeatureCollection(roads) || !isVectorFeatureCollection(buildings)) {
            throw new Error('Expected vector roads and buildings.');
        }

        // One upward image per road centroid. Only buildings can obscure the sky.
        const result = await new ComputeRender().run({
            layers: [{ id: 'buildings', collection: buildings, type: 'buildings' }],
            viewpoints: { collection: roads, sampling: { directions: 1, pitchDeg: 90 } },
            aggregation: { type: 'classes', includeBackground: true, backgroundLayerType: 'sky' },
        });
        for (const road of result.features) {
            const compute = road.properties!.compute;
            compute.skyPercent = 100 * compute.render.classes.sky;
        }

        for (const type of ['surface', 'parks', 'water'] as const) {
            map.loadCollection(type, { collection: await db.getLayer('table_osm_' + type), type });
        }
        const layer = 'Visible sky (%)';
        map.loadCollection(layer, { collection: result, type: 'roads' });
        map.updateColorMap(layer, {
            colorMap: { domainSpec: { type: ColorMapDomainStrategy.USER, params: [0, 100] } },
        });
        map.updateThematic(layer, { collection: result, property: 'properties.compute.skyPercent' });
        map.updateRenderInfo(layer, { isColorMap: true });
        map.loadCollection('buildings', { collection: buildings, type: 'buildings' });
        map.updateRenderInfo('buildings', { opacity: 0.85, isClick: false });
        map.ui.setAttribution([{ text: '© OpenStreetMap contributors', url: 'https://www.openstreetmap.org/copyright' }]);
        map.fitBounds();
        map.draw();
    } finally {
        await db.destroy();
    }
}

void runExample(main);
