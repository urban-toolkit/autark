import { writeFile } from 'node:fs/promises';
import { relative, sep } from 'node:path';
import type { AutkMap } from '@urban-toolkit/autk-map';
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

const path = '/gallery/src/autk-map/map18.html';

test('MAP18 preserves the selected pixels and their means across cached bands', async ({ page }) => {
    let requests = 0;
    page.on('request', request => { if (request.url().endsWith('manhattan-sentinel.tif')) requests++; });
    await page.goto(path);
    await expect(page.locator('#map-status')).toHaveText('Interactive map', { timeout: 20000 });
    const loaded = requests;
    expect(loaded).toBe(1);
    const canvas = page.locator('.map-stage canvas').first();
    const output = page.locator('#tile-count');
    const means = page.locator('#bands strong');
    const count = page.locator('#pixels');
    const clear = page.getByRole('button', { name: 'Clear selection' });
    const restore = page.getByRole('button', { name: 'Restore selection' });
    await expect(means).toHaveText(['784', '925', '903', '1,626']);
    await expect(restore).toBeDisabled();

    // Central Park and the reservoir must be below the image, even when the grid is shown.
    const opacity = page.getByRole('slider', { name: 'Image opacity' });
    const points: [number, number][] = [[382, 243], [440, 214]];
    await expect(opacity).toHaveAttribute('aria-valuetext', '85%');
    await opacity.press('Home');
    const context = await mapPixels(canvas, points);
    expect(context[0][1]).toBeGreaterThan(context[0][2]);
    expect(context[1][2]).toBeGreaterThan(context[1][1]);
    await opacity.press('End');
    const raster = await mapPixels(canvas, points);
    expect(raster[0][1]).toBeGreaterThan(raster[1][1] + 60);
    await opacity.fill('0.5');
    const half = await mapPixels(canvas, points);
    half.forEach((pixel, i) => pixel.forEach((channel, j) => {
        expect(Math.abs(channel - (context[i][j] + raster[i][j]) / 2)).toBeLessThanOrEqual(2);
    }));
    await canvas.click();
    await expect(output).toHaveText('1 tile selected');
    // Independently project the 10 m pixel centers to lon/lat and bin by XYZ.
    // The center hits 14/4825/6155. The western edge tile 14/4823/6155 has only 12,560 pixels.
    await expect(count).toContainText('34,246');
    await opacity.fill('0.85');
    await expect(means).toHaveText(['731', '872', '847', '1,952']);
    const edge = { x: 40, y: 200 };
    await canvas.click({ position: edge });
    await expect(output).toHaveText('2 tiles selected');
    await expect(count).toContainText('46,806');
    const combined = ['852', '998', '996', '2,010'];
    await expect(means).toHaveText(combined);
    await page.mouse.move(0, 0);
    const sample: [number, number][] = [[350, 210], [350, 260], [350, 290], [425, 350]];
    const infrared = await mapPixels(canvas, sample);
    for (const name of ['Red', 'Blue', 'Green', 'Near infrared']) {
        await page.getByRole('radio', { name: new RegExp(name) }).check();
        const colors = await mapPixels(canvas, sample);
        if (name === 'Near infrared') expect(colors).toEqual(infrared);
        else expect(colors).not.toEqual(infrared);
        await expect(output).toHaveText('2 tiles selected');
        await expect(means).toHaveText(combined);
    }
    await clear.click();
    await expect(output).toHaveText('Whole image');
    await expect(count).toContainText('393,216');
    await restore.click();
    await expect(means).toHaveText(combined);
    await page.getByRole('radio', { name: /Red/ }).check();
    await canvas.click({ position: edge });
    await expect(count).toContainText('34,246');
    await canvas.click();
    await expect(output).toHaveText('Whole image');
    expect(requests).toBe(loaded);
    await page.setViewportSize({ width: 320, height: 780 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
});

test('MAP18 standalone program changes the rendered band when a tile is selected and removed', async ({ page }, info) => {
    await page.goto(path);
    await page.locator('details.example-source summary').click();
    const code = page.locator('details.example-source code');
    await expect(code).toContainText('map.updateRasterBand');
    const source = await code.innerText();
    expect(source).toContain(await page.locator('.task-code').innerText());
    const host = info.outputPath('index.html');
    await writeFile(host, '<canvas width="960" height="540"></canvas>');
    await writeFile(info.outputPath('example.ts'), source + '\nexport { map, layer };');
    await page.goto('/' + relative(process.cwd(), host).split(sep).join('/'));
    const layers = await page.evaluate(async () => {
        const { map, layer }: { map: AutkMap; layer: string } = await import(new URL('example.ts', location.href).href);
        while (!map.getTileStats(layer)?.idle || !map.getTileStats(layer)?.selectedTiles) {
            await new Promise(requestAnimationFrame);
        }
        return map.getLayerOrder();
    });
    expect(layers).toEqual(['land', 'parks', 'water', 'streets', 'Sentinel-2']);
    const canvas = page.locator('canvas').first();
    // Sample the park outside the selected tile to distinguish recoloring from highlighting.
    const locations: [number, number][] = [[410, 340], [425, 360], [405, 370]];
    const red = await mapPixels(canvas, locations);
    await canvas.click();
    await page.mouse.move(0, 0);
    await expect.poll(async () => mapPixels(canvas, locations)).not.toEqual(red);
    await canvas.click();
    await page.mouse.move(0, 0);
    await expect.poll(async () => mapPixels(canvas, locations)).toEqual(red);
});
