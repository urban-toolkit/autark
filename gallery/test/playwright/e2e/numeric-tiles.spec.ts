import { writeFile } from 'node:fs/promises';
import { relative, sep } from 'node:path';
import type { AutkMap } from '@urban-toolkit/autk-map';
import { test, expect, mapPixels } from '../test';

const path = '/gallery/src/autk-map/map16.html';
// Rasterio, EPSG:32618, column 384 and row 257 of the crop at (-73.9665, 40.7812).
const center = [386, 622, 376, 5440];

test('MAP16 switches cached bands and blends the image over streets, parks and water', async ({ page }) => {
    const reads: string[] = [];
    page.on('request', request => {
        if (request.url().endsWith('manhattan-sentinel.tif')) reads.push(request.headers().range ?? '');
    });
    const band = page.locator('#tile-band');
    const opacity = page.getByRole('slider', { name: 'Image opacity' });
    const output = page.locator('#sample-values');
    const canvas = page.locator('canvas').first();
    const opening = Promise.withResolvers<void>();
    await page.route('**/manhattan-sentinel.tif', async route => {
        await opening.promise;
        await route.continue();
    }, { times: 1 });
    await page.goto(path);
    await expect(band).toBeDisabled();
    await expect(opacity).toBeDisabled();
    opening.resolve();
    await expect(page.locator('#map-status')).toHaveText('Interactive map', { timeout: 20000 });
    expect(reads.length).toBeGreaterThan(0);
    expect(reads.every(range => range.startsWith('bytes='))).toBe(true);
    const loaded = reads.length;
    await expect(output.locator('strong')).toHaveText('Near infrared 5440');
    await expect(output.locator('span, strong')).toHaveText(['Blue 386', 'Green 622', 'Red 376', 'Near infrared 5440']);

    // Central Park and the reservoir, away from the sample marker.
    const locations: [number, number][] = [[545, 246], [595, 219]];
    await opacity.press('Home');
    await expect(opacity).toHaveAttribute('aria-valuetext', '0%');
    const context = await mapPixels(canvas, locations);
    expect(context[0][1]).toBeGreaterThan(context[0][2]);
    expect(context[1][2]).toBeGreaterThan(context[1][1]);
    await opacity.press('End');
    const infrared = await mapPixels(canvas, locations);
    expect(infrared[0][1]).toBeGreaterThan(infrared[1][1] + 60);
    await opacity.fill('0.5');
    await expect(page.locator('#opacity-value')).toHaveText('50%');
    const blended = await mapPixels(canvas, locations);
    blended.forEach((pixel, i) => pixel.forEach((value, channel) => {
        const midpoint = (context[i][channel] + infrared[i][channel]) / 2;
        expect(Math.abs(value - midpoint)).toBeLessThanOrEqual(2);
    }));

    await opacity.press('End');
    await band.selectOption('2');
    await expect(output.locator('strong')).toHaveText('Red 376');
    const red = await mapPixels(canvas, locations);
    expect(red[0][1]).toBeLessThan(infrared[0][1] - 60);
    await page.locator('#tile-palette').selectOption('magma');
    expect(await mapPixels(canvas, locations)).not.toEqual(red);
    await page.locator('#tile-palette').selectOption('viridis');
    await band.selectOption('3');
    expect(await mapPixels(canvas, locations)).toEqual(infrared);
    expect(reads).toHaveLength(loaded);

    await canvas.click({ position: { x: 595, y: 219 } });
    await expect(output.locator('strong')).toHaveText('Near infrared 64');
    await canvas.click({ position: { x: 65, y: 156 } });
    await expect(output).toHaveText('Outside the image');
    await page.getByRole('button', { name: 'Read map center' }).click();
    await expect(output.locator('strong')).toHaveText('Near infrared 5440');
    await page.setViewportSize({ width: 390, height: 840 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});

test('MAP16 copies the active band, palette and opacity into a standalone map', async ({ page }, info) => {
    await page.goto(path);
    await page.locator('#tile-band').selectOption('1', { timeout: 20000 });
    await page.locator('#tile-palette').selectOption('magma');
    await page.locator('details.example-source summary').click();
    await page.locator('#opacity').fill('0.35');
    const code = page.locator('details.example-source code');
    await expect(code).toContainText('opacity: 0.35');
    const source = await code.innerText();
    expect(source).toContain('SEQ_MAGMA');
    expect(source).toContain('map.updateRasterBand(layer, { band: 1 })');
    expect(source).toContain(await page.locator('.task-code').innerText());
    const host = info.outputPath('index.html');
    await writeFile(host, '<canvas width="960" height="540"></canvas>');
    await writeFile(info.outputPath('example.ts'), source + '\nexport { map, values };');
    await page.goto('/' + relative(process.cwd(), host).split(sep).join('/'));
    const result = await page.evaluate(async () => {
        const { map, values }: { map: AutkMap; values: number[] } = await import(new URL('example.ts', location.href).href);
        return { layers: map.getLayerOrder(), values };
    });
    expect(result).toEqual({ layers: ['land', 'Sentinel-2 · DN'], values: center });
});
