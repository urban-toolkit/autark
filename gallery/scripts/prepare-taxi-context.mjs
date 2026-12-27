// Run node gallery/scripts/prepare-taxi-context.mjs from the repository root.
// The local Manhattan extract contains OpenStreetMap data © OpenStreetMap contributors (ODbL).
import { writeFile } from 'node:fs/promises';
import { area, featureCollection, simplify, truncate } from '@turf/turf';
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
    const features = await page.evaluate(async () => {
        const { taxiContext } = await import('/gallery/scripts/taxi-context.ts');
        return taxiContext();
    });
    // Omit shapes smaller than one grid cell and simplify well below the 100 m spacing.
    const shapes = featureCollection(features.filter(f => area(f) >= 10000));
    const context = truncate(simplify(shapes, { tolerance: 0.00006, highQuality: true }), { precision: 6 });
    await writeFile('gallery/public/data/taxi-context.geojson', JSON.stringify(context) + '\n');
} finally {
    await browser.close();
    await server.close();
}
