import { test, expect } from '../test';

test('DB07 compares centroid and geometry distances for roads and buildings', async ({ page }) => {
    await page.goto('/gallery/src/autk-db/db07.html');
    await expect(page.locator('[data-example-status]')).toHaveAttribute('data-state', 'ready', { timeout: 30000 });
    const target = page.getByLabel('Join near');
    const measure = page.getByLabel('Measure', { exact: true });
    const left = (await target.boundingBox())!;
    const right = (await measure.boundingBox())!;
    expect(right.y).toBeCloseTo(left.y, 0);
    expect(right.x).toBeGreaterThan(left.x + left.width);
    const legend = page.locator('[id^="autkMapLegend-"]');
    await page.locator('details.example-source summary').click();

    const program = page.locator('details.example-source code');

    async function check(layer: string, useCentroid: boolean) {
        await expect(measure).toBeEnabled();
        await expect(legend).toContainText(`table_osm_${layer}`);
        await expect(program).toContainText(`autoLoadLayers: { layers: ['${layer}'] }`);
        for (const code of [page.locator('.task-code'), program]) {
            await expect(code).toContainText(`table_osm_${layer}`);
            await expect(code).toContainText(`near: { distance: 200, useCentroid: ${useCentroid} }`);
        }
        return Number(await legend.locator('svg text').last().textContent());
    }

    await expect(measure).toHaveValue('centroid');
    const roads = await check('roads', true);
    await measure.selectOption({ label: 'Distance to geometry' });
    const roadGeometry = await check('roads', false);
    expect(roadGeometry).toBeGreaterThan(roads);
    await target.selectOption('buildings');
    const buildingGeometry = await check('buildings', false);
    await measure.selectOption({ label: 'Distance to centroid' });
    expect(await check('buildings', true)).toBeLessThan(buildingGeometry);
    await target.selectOption('roads');
    expect(await check('roads', true)).toBe(roads);
    await page.setViewportSize({ width: 390, height: 844 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});
