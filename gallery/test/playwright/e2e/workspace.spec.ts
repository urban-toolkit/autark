import { test, expect } from '../test';

for (const name of ['move-panels', 'map-controls']) {
    test(name, async ({ page }) => {
        await page.goto('/gallery/src/autk-ui/' + name + '.html');
        if (name === 'move-panels') {
            const menu = page.getByLabel('Move District summary');
            const notes = page.locator('textarea');
            await notes.fill('Keep me');
            const original = await notes.elementHandle();
            await menu.selectOption('bottom');
            await expect(page.locator('[data-workspace-region="bottom"]').getByLabel('Move District summary')).toBeAttached();
            await page.locator('#main button').first().click();
            expect(await original.evaluate(node => node.isConnected)).toBe(true);
            await expect(notes).toHaveValue('Keep me');
            await expect(menu).toHaveValue('right');
        } else {
            const ramp = page.locator('.autk-color-ramp').first();
            await expect(ramp).toBeAttached();
            const draw = page.locator('[data-selection-tool="rectangle"]');
            await draw.click();
            await expect(draw).toHaveAttribute('aria-pressed', 'true');
            const layer = page.getByLabel('Show legend for Neighborhoods');
            await layer.click();
            await expect(ramp).not.toBeAttached();
            await layer.click();
            await expect(ramp).toBeAttached();
        }
        await page.setViewportSize({ width: 390, height: 900 });
        await expect(page.locator('[data-workspace-mode="mobile"]').first()).toBeAttached();
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    });
}
