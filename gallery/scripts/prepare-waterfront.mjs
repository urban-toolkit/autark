// Run node gallery/scripts/prepare-waterfront.mjs from the repository root.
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
        const { loadDistrict } = await import('/gallery/src/autk-compute/downtown.ts');
        const { streetObservers, shores } = await import('/gallery/src/autk-compute/waterfront.ts');
        const { roads, buildings, background } = await loadDistrict('waterfront', ['water']);
        const sea = background[0].collection.features.find(f => f.properties.water === 'sea');
        const vertices = sea.geometry.coordinates.flat(2);
        for (const [x, y] of Object.values(shores).flat()) {
            if (!vertices.some(([east, north]) => east === x && north === y)) throw new Error('Missing shore vertex');
        }
        const origins = streetObservers(roads);
        origins.features = origins.features.filter(f => f.properties.name === 'Fletcher Street');
        if (!origins.features.length) throw new Error('Missing street samples');
        return {
            source: '© OpenStreetMap contributors · lower_mnt.osm.pbf · https://www.openstreetmap.org/copyright',
            crs: 'EPSG:32618', origins, target: shores['East River'][0],
            layers: [{ id: 'blocks', type: 'buildings', collection: buildings }],
        };
    });
    // Keep every whole building whose bounds intersect the envelope of the sight lines.
    const coordinates = [data.target, ...data.origins.features.map(f => f.geometry.coordinates)];
    const x = coordinates.map(p => p[0]);
    const y = coordinates.map(p => p[1]);
    const layer = data.layers[0];
    layer.collection.features = layer.collection.features.filter(f => {
        const box = computeBoundingBox(f.geometry);
        return box && box.maxLon >= Math.min(...x) && box.minLon <= Math.max(...x) &&
            box.maxLat >= Math.min(...y) && box.minLat <= Math.max(...y);
    });
    const json = JSON.stringify(data, (key, value) => key === 'autkId' || key === 'sourceAutkIds' ? undefined : value);
    await writeFile('gallery/public/data/waterfront.json', json + '\n');
} finally {
    await browser.close();
    await server.close();
}
