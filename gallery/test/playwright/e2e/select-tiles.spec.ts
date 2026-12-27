import { test, expect } from '../test';

for (const name of ['select-imagery', 'select-raster']) {
    test(`${name} toggles and restores tiles without fetching more data`, async ({ page }) => {
        let requests = 0;
        if (name === 'select-imagery') {
            await page.route('https://server.arcgisonline.com/**', route => {
                requests++;
                return route.fulfill({ contentType: 'image/png', body: Buffer.from(
                    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64') });
            });
        } else {
            page.on('request', request => { if (request.url().endsWith('rgb-imagery.tif')) requests++; });
        }
        await page.goto(`/gallery/src/autk-map/${name}.html`);
        await expect(page.locator('#map-status')).toHaveText('Interactive map', { timeout: 20000 });
        const loaded = requests;
        expect(loaded).toBeGreaterThan(0);
        const canvas = page.locator('.map-stage canvas').first();
        const output = page.locator('#tile-count');
        await canvas.click();
        await expect(output).toHaveText(/^[1-9][0-9]* tiles? selected$/);
        const count = await output.innerText();
        await page.locator('#clear-tiles').click();
        await expect(output).toHaveText('0 tiles selected');
        await page.locator('#restore-tiles').click();
        await expect(output).toHaveText(count);
        if (name === 'select-raster') await page.locator('#tile-band').selectOption('2');
        await canvas.click();
        await expect(output).toHaveText('0 tiles selected');
        expect(requests).toBe(loaded);
    });
}
