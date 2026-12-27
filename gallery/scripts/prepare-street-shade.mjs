// Run node gallery/scripts/prepare-street-shade.mjs from the repository root.
import { computeBoundingBox } from '@urban-toolkit/autk-core';
import { writeFile } from 'node:fs/promises';
import { chromium } from 'playwright';
import { createServer } from 'vite';

const server = await createServer({
    configFile: 'gallery/test/playwright/vite.config.mjs',
    server: { host: '127.0.0.1', port: 0 },
    logLevel: 'error',
});
await server.listen();
const browser = await chromium.launch({ channel: 'chrome' });
try {
    const page = await browser.newPage();
    await page.goto(new URL('/gallery/index.html', server.resolvedUrls.local[0]).href);
    const data = await page.evaluate(async () => {
        const { loadDistrict, points } = await import('/gallery/src/autk-compute/downtown.ts');
        const { sample, sun } = await import('/gallery/src/autk-compute/street-samples.ts');
        const { roads, buildings } = await loadDistrict();
        const samples = [];
        for (const road of roads.features) {
            if (road.properties?.name === 'Fletcher Street') sample(road.geometry, samples);
        }
        // Match the gallery sample within one meter in UTM zone 18N.
        const observer = samples.find(([x, y]) => Math.hypot(x - 583935.87, y - 4506697.35) < 1);
        if (!observer) throw new Error('Fletcher Street sample missing');
        return {
            source: '© OpenStreetMap contributors · lower_mnt.osm.pbf · https://www.openstreetmap.org/copyright',
            crs: 'EPSG:32618',
            scene: {
                coordinateOrigin: observer.slice(0, 2),
                layers: [{ id: 'blocks', type: 'buildings', collection: buildings }],
                receivers: points([observer]),
            },
            // June solstice, midpoints of 15-minute intervals from 9 a.m. to 3 p.m. solar time.
            sunDirections: Array.from({ length: 24 }, (_, i) => sun(9 + (i + 0.5) / 4, 23.44)),
        };
    });
    const [x, y] = data.scene.coordinateOrigin;
    const layer = data.scene.layers[0];
    const features = layer.collection.features.filter(feature => {
        const b = computeBoundingBox(feature.geometry);
        return b && b.maxLon >= x - 125 && b.minLon <= x + 125 && b.maxLat >= y - 125 && b.minLat <= y + 125;
    });
    layer.collection = { type: 'FeatureCollection', features };
    const json = JSON.stringify(data, (key, value) => key === 'autkId' || key === 'sourceAutkIds' ? undefined : value);
    await writeFile('gallery/public/data/fletcher-street.json', json + '\n');
} finally {
    await browser.close();
    await server.close();
}
