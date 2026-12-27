import { test, expect } from '../test';

test('MAP02 keeps the GeoJSON input fixed when the workspace projection changes', async ({ page }) => {
    const title = 'Reproject a GeoJSON layer';
    await page.goto('/gallery/index.html?module=autk-map');
    const card = page.locator('[data-id="MAP02"]');
    await expect(card.locator('h3')).toHaveText(title);
    await card.getByRole('link').click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(title);
    await page.locator('details.example-source summary').click();

    // Proj4js reference coordinates for Chicago at longitude -87.665 and latitude 41.855.
    async function check(crs: string, name: string, y: string) {
        await expect(page.locator('[data-example-status]')).toHaveAttribute('data-state', 'ready');
        await expect(page.locator('#crs-input')).toHaveText('EPSG:4326');
        await expect(page.locator('#crs-code')).toHaveText(crs);
        await expect(page.locator('#crs-name')).toHaveText(name);
        await expect(page.locator('#crs-units')).toHaveText('meters');
        await expect(page.locator('#crs-center-x')).toHaveText('-9758823.16');
        await expect(page.locator('#crs-center-y')).toHaveText(y);
        for (const code of [page.locator('.task-code'), page.locator('details.example-source code')]) {
            await expect(code).toContainText("sourceCrs: 'EPSG:4326'");
            await expect(code).toContainText(`crs: '${crs}'`);
        }
    }

    await check('EPSG:3395', 'World Mercator', '5110765.55');
    await page.getByRole('button', { name: 'EPSG:3857' }).click();
    await check('EPSG:3857', 'Web Mercator', '5139283.83');
    await page.getByRole('button', { name: 'EPSG:3395' }).click();
    await check('EPSG:3395', 'World Mercator', '5110765.55');
    await page.setViewportSize({ width: 390, height: 844 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});
