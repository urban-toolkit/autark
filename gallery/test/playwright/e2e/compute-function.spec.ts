import { test, expect } from '../test';

test('A05 keeps one legend and one credit strip when switching GPU inputs', async ({ page }) => {
    await page.goto('/gallery/src/autk-map/compute-function.html');
    const input = page.getByLabel('Input', { exact: true });
    const stage = page.locator('.map-stage');
    const legend = stage.locator('[id^="autkMapLegend-"]');
    const credits = stage.locator('.autk-map-attribution');
    await page.locator('details.example-source summary').click();

    async function check(variant: 'polygons' | 'roads') {
        await expect(input).toBeEnabled({ timeout: 30000 });
        await expect(page.locator('[data-example-status]')).toHaveAttribute('data-state', 'ready');
        await expect(input).toHaveValue(variant);
        const layer = variant === 'roads' ? 'table_osm_roads' : 'neighborhoods';
        await expect(legend).toHaveCount(1);
        await expect(legend).toContainText(layer);
        await expect(credits).toHaveCount(1);
        await expect(credits).toContainText('Made with Autark');
        for (const code of [page.locator('.task-code'), page.locator('details.example-source code')]) {
            await expect(code).toContainText(layer);
            if (variant === 'roads') await expect(code).toContainText('projected meters (EPSG:3395)');
        }
    }

    await check('polygons');
    for (let cycle = 0; cycle < 2; cycle++) {
        await input.selectOption('roads');
        await check('roads');
        await input.selectOption('polygons');
        await check('polygons');
    }
    await expect(input.locator('option[value="roads"]')).toContainText('projected m, EPSG:3395');
    await page.setViewportSize({ width: 390, height: 844 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});
