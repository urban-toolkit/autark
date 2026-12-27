// From the repository root, run node gallery/scripts/prepare-window-scene.mjs.
// Use the same OSM import and ground mask as COMPUTE03, without saving scores or session IDs.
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
        const { loadCity, windowScene, crs } = await import('/gallery/src/autk-compute/window-scene.ts');
        const city = await loadCity();
        const target = city.buildings.features.find(f => f.id === 169362470);
        if (target?.properties?.name !== 'Battery Maritime Building') throw new Error('Check the OSM extract.');
        return {
            source: '© OpenStreetMap contributors · lower_mnt.osm.pbf · https://www.openstreetmap.org/copyright',
            crs, ...windowScene(city, target),
        };
    });
    const json = JSON.stringify(data, (key, value) => key === 'autkId' || key === 'sourceAutkIds' ? undefined : value);
    await writeFile('gallery/public/data/battery-maritime.json', json + '\n');
} finally {
    await browser.close();
    await server.close();
}
