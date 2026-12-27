import { test, expect } from '../test';

test('B04 reads the GeoTIFF by range and recolors cached bands', async ({ page }) => {
    const reads: string[] = [];
    page.on('request', request => {
        if (request.url().endsWith('rgb-imagery.tif')) reads.push(request.headers().range ?? '');
    });
    await page.goto('/gallery/src/autk-map/numeric-tiles.html');
    await expect(page.locator('#map-status')).toHaveText('Interactive map', { timeout: 20000 });
    expect(reads.length).toBeGreaterThan(0);
    expect(reads.every(range => range.startsWith('bytes='))).toBe(true);
    const loaded = reads.length;
    await page.locator('#tile-band').selectOption('2');
    await page.locator('#tile-palette').selectOption('magma');
    await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
    expect(reads).toHaveLength(loaded);
    await page.getByRole('button', { name: 'Read map center' }).click();
    // Full-resolution pixel (394, 359) in the original EPSG:32618 file.
    await expect(page.locator('#sample-values')).toHaveText('Band 1 · 16 / Band 2 · 25 / Band 3 · 14');
    await page.setViewportSize({ width: 390, height: 840 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});
