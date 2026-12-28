import { test, expect, mapPixels } from '../test';

for (const scale of [1, 2]) {
    test.describe(`MAP17 at ${scale}×`, () => {
        test.use({ deviceScaleFactor: scale, hasTouch: scale === 2 });

        test('refines a fixed grid and restores the saved region over later edits', async ({ page }) => {
            let requests = 0;
            await page.route('https://server.arcgisonline.com/**', route => {
                requests++;
                return route.fulfill({ contentType: 'image/png', body: Buffer.from(
                    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64') });
            });
            await page.goto('/gallery/src/autk-map/map17.html');
            await expect(page.locator('#map-status')).toHaveText('Interactive map', { timeout: 20000 });
            const loaded = requests;
            expect(loaded).toBeGreaterThan(0);
            const canvas = page.locator('.map-stage canvas').first();
            const grid = page.getByRole('checkbox', { name: 'Show selection grid' });
            const save = page.getByRole('button', { name: 'Save selection' });
            const restore = page.getByRole('button', { name: 'Restore selection' });
            const clear = page.getByRole('button', { name: 'Clear selection' });
            const count = page.locator('#tile-count');
            const blocks = page.locator('#block-count');
            const total = scale === 1 ? 16 : 4;
            await expect(save).toBeDisabled();
            await expect(page.locator('#selection-zoom')).toHaveText('15');
            await expect(page.locator('#imagery-zoom')).toHaveText(scale === 1 ? '13' : '14');

            // A zoom-15 tile spans 64 CSS pixels at camera zoom 13 on both displays.
            const row: [number, number][] = Array.from({ length: 128 }, (_, x) => [x, 100]);
            const lines = await mapPixels(canvas, row);
            await grid.uncheck();
            const image = await mapPixels(canvas, row);
            const edges = lines.flatMap(([r], i) => r > image[i][0] + 20 ? [i] : []);
            expect(edges.length).toBeGreaterThanOrEqual(2);
            expect(edges).toContain(edges[0] + 64);
            await grid.check();
            expect(await mapPixels(canvas, row)).toEqual(lines);

            if (scale === 2) await canvas.tap();
            else await canvas.click();
            await expect(count).toHaveText(`${total} tiles selected`);
            await expect(blocks).toHaveText('1');
            await expect(page.locator('#last-tile')).toHaveText('15 / 12460 / 18526');
            await expect(restore).toBeDisabled();
            await save.click();
            await expect(page.locator('#saved-status')).toContainText(`Saved ${total} tiles`);
            await clear.click();
            await restore.click();
            await expect(count).toHaveText(`${total} tiles selected`);
            expect(requests).toBe(loaded);

            await canvas.hover();
            await page.mouse.wheel(0, -375);
            await expect(page.locator('#click-size')).toHaveText('Each click covers one tile.');
            await canvas.click();
            await expect(count).toHaveText(`${total - 1} tiles selected`);
            await expect(blocks).toHaveText(scale === 1 ? '6' : '3');
            await restore.click();
            await expect(count).toHaveText(`${total} tiles selected`);
            await expect(blocks).toHaveText('1');
            await canvas.click();
            await expect(count).toHaveText(`${total - 1} tiles selected`);
            await clear.click();
            await expect(count).toHaveText('0 tiles selected');
            await expect(blocks).toHaveText('0');
            await restore.click();
            await expect(count).toHaveText(`${total} tiles selected`);
            await canvas.click();
            await save.click();
            await clear.click();
            await restore.click();
            await expect(count).toHaveText(`${total - 1} tiles selected`);
        });
    });
}

test('map18 toggles and restores tiles without fetching more data', async ({ page }) => {
    let requests = 0;
    page.on('request', request => { if (request.url().endsWith('rgb-imagery.tif')) requests++; });
    await page.goto('/gallery/src/autk-map/map18.html');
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
    await page.locator('#tile-band').selectOption('2');
    await canvas.click();
    await expect(output).toHaveText('0 tiles selected');
    expect(requests).toBe(loaded);
});
