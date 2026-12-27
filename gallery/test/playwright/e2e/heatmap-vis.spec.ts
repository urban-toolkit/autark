import { test, expect } from '../test';

test('DB08 varies grid size, search radius and Gaussian smoothing independently', async ({ page }) => {
    await page.goto('/gallery/src/autk-db/db08.html');
    const status = page.locator('[data-example-status]');
    await expect(status).toHaveAttribute('data-state', 'ready', { timeout: 30000 });
    const grid = page.getByLabel('Grid resolution');
    const radius = page.getByLabel('Search radius');
    const smoothing = page.getByLabel('Smoothing (σ)');
    const legend = page.locator('[id^="autkMapLegend-"]');
    const row = (await grid.boundingBox())!.y;
    expect((await radius.boundingBox())!.y).toBeCloseTo(row, 0);
    expect((await smoothing.boundingBox())!.y).toBeCloseTo(row, 0);
    await page.locator('details.example-source summary').click();

    const focus = page.locator('.task-code');
    const program = page.locator('details.example-source code');

    async function check(cells: number, distance: number, sigma: number) {
        await expect(grid).toBeEnabled({ timeout: 30000 });
        await expect(status).toHaveAttribute('data-state', 'ready');
        await expect(legend).toHaveCount(1);
        await expect(focus).toHaveText(/^await db\.buildHeatmap\(\{[^;]*\}\);$/);
        await expect(program).toContainText("autoLoadLayers: { layers: ['surface'] }");
        await expect(program).toContainText("map.loadCollection('heatmap'");
        await expect(program).not.toContainText("db.getLayer('noise')");
        for (const code of [focus, program]) {
            await expect(code).toContainText(`grid: { rows: ${cells}, columns: ${cells} }`);
            await expect(code).toContainText(`near: { distance: ${distance} }`);
            await expect(code).toContainText(`smoothingSigma: ${sigma},`);
        }
        return Number(await legend.locator('svg text').last().textContent());
    }

    const initial = await check(60, 200, 2);
    await smoothing.selectOption({ label: 'None' });
    const raw = await check(60, 200, 0);
    expect(raw).toBeGreaterThan(initial);
    expect(Number.isInteger(raw)).toBe(true);
    await radius.selectOption({ label: '100 m' });
    expect(await check(60, 100, 0)).toBeLessThan(raw);
    await grid.selectOption({ label: '120 × 120' });
    await check(120, 100, 0);
    await smoothing.selectOption({ label: '1 cell' });
    await check(120, 100, 1);
    await radius.selectOption({ label: '400 m' });
    expect(await check(120, 400, 1)).toBeGreaterThan(raw);
    await smoothing.selectOption({ label: '4 cells' });
    await check(120, 400, 4);
    await grid.selectOption({ label: '240 × 240' });
    await check(240, 400, 4);
    await page.setViewportSize({ width: 390, height: 844 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});
