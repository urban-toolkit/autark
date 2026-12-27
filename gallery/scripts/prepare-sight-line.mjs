// Run node gallery/scripts/prepare-sight-line.mjs from the repository root.
// Keep only buildings whose bounds overlap the Church Street to One WTC segment's bounds.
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
        const { sightLines, roof, sightCorridor } = await import('/gallery/src/autk-compute/sight-lines.ts');
        const { roads, buildings } = await loadDistrict('sight_lines');
        const { start, scene } = sightLines(roads, buildings);
        const [x, y] = scene.coordinateOrigin;
        scene.layers[0].collection = sightCorridor(scene.layers[0].collection, start.geometry.coordinates, x, y);
        return {
            source: '© OpenStreetMap contributors · lower_mnt.osm.pbf · https://www.openstreetmap.org/copyright',
            crs: 'EPSG:32618', scene, origins: { type: 'FeatureCollection', features: [start] }, target: [x, y, roof],
        };
    });
    const json = JSON.stringify(data, (key, value) => key === 'autkId' || key === 'sourceAutkIds' ? undefined : value);
    await writeFile('gallery/public/data/church-street.json', json + '\n');
} finally {
    await browser.close();
    await server.close();
}
