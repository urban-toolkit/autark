import type { Page } from '@playwright/test';
import { examples } from '../../../catalog';
import { expect, test } from '../test';

async function openExample(page: Page, id: string) {
    const example = examples.find(item => item.id === id)!;
    await page.goto('/gallery/' + example.path);
    await expect(page.locator('.map-stage')).toHaveAttribute('aria-busy', 'false', { timeout: 30000 });
    await expect(page.locator('[data-state="error"]')).toHaveCount(0);
    await expect(page.locator('h1')).toHaveText(example.title);
    await expect(page.locator('.example-source')).not.toHaveAttribute('open');
}

async function narrow(page: Page) {
    await page.setViewportSize({ width: 390, height: 844 });
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
}

test('U09 toggles Chicago borders and keeps one control after a CRS change', async ({ page }) => {
    await openExample(page, 'U09');
    const borders = page.getByRole('checkbox', { name: 'Show community borders' });
    await expect(borders).toBeChecked();
    const map = page.locator('.map-stage canvas');
    const initial = await map.screenshot();
    await borders.uncheck();
    await expect.poll(async () => (await map.screenshot()).equals(initial)).toBe(false);
    await borders.check();
    await expect.poll(async () => (await map.screenshot()).equals(initial)).toBe(true);
    await page.getByRole('button', { name: 'EPSG:3857' }).click();
    await expect(page.locator('#crs-code')).toHaveText('EPSG:3857');
    await expect(borders).toHaveCount(1);
    await borders.uncheck();
    await narrow(page);
});

test('U10 swaps displayed layers through the original variant handler', async ({ page }) => {
    await openExample(page, 'U10');
    const group = page.getByRole('group', { name: 'Show', exact: true });
    for (const [label, role] of [['Buildings', 'buildings'], ['Tram stops', 'points'], ['Roads', 'roads']]) {
        const button = group.getByRole('button', { name: label });
        await button.click();
        await expect(page.locator('#role')).toHaveText('Rendering ' + role);
        await expect(button).toHaveAttribute('aria-pressed', 'true');
        await expect(page.locator('select[data-variant-parameter="variant"]')).toHaveValue(role);
    }
    await narrow(page);
});

test('U11 counts the linked chart selection and clears it on deselection', async ({ page }) => {
    await openExample(page, 'U11');
    const count = page.locator('#plot .autk-kpi-value');
    await expect(count).toHaveText('0');
    const bar = page.locator('#plotBody rect.autkMark').first();
    await bar.click();
    await expect(count).toHaveText('1');
    await bar.click();
    await expect(count).toHaveText('0');
    await narrow(page);
});

test('U12 selects a Venice style by keyboard and restores focus', async ({ page }) => {
    await openExample(page, 'U12');
    const menu = page.getByRole('button', { name: /Map style/ });
    await menu.press('ArrowDown');
    await expect(page.getByRole('menuitem', { name: 'Google' })).toBeFocused();
    await page.keyboard.press('End');
    await page.keyboard.press('Enter');
    await expect(page.locator('#variant')).toHaveValue('dark');
    await expect(page).toHaveURL(/variant=dark/);
    await expect(menu).toBeFocused();
    await narrow(page);
});

test('U14 resets both original sliders and leaves border visibility unchanged', async ({ page }) => {
    await openExample(page, 'U14');
    const buildings = page.locator('#opacity');
    const districts = page.locator('#district-opacity');
    await buildings.press('Home');
    await districts.press('End');
    await expect(buildings).toHaveValue('0');
    await expect(districts).toHaveValue('1');
    await page.locator('#show-borders').uncheck();
    await page.getByRole('button', { name: 'Reset opacity' }).click();
    await expect(buildings).toHaveValue('0.75');
    await expect(districts).toHaveValue('0.3');
    await expect(page.locator('#opacity-value')).toHaveText('75%');
    await expect(page.locator('#district-opacity-value')).toHaveText('30%');
    await expect(page.locator('#show-borders')).not.toBeChecked();
    await narrow(page);
});

test('U15 dismisses tour help with Escape without replacing the replay action', async ({ page }) => {
    await openExample(page, 'U15');
    const help = page.getByRole('button', { name: 'Tour help' });
    const guide = page.getByRole('dialog', { name: 'Explore after the tour' });
    await help.click();
    await expect(guide).toContainText('Replay tour');
    await page.keyboard.press('Escape');
    await expect(guide).toBeHidden();
    await expect(help).toBeFocused();
    await expect(page.locator('#replay')).toBeVisible();
    await narrow(page);
});

test('U16 chooses a coloring in the original select and updates the Berlin legend', async ({ page }) => {
    await openExample(page, 'U16');
    await narrow(page);
    const trigger = page.getByRole('button', { name: /Coloring/ });
    await trigger.click();
    const picker = page.getByRole('dialog', { name: 'Coloring' });
    const select = picker.getByRole('combobox');
    await select.selectOption('sequential');
    await expect(picker).toBeHidden();
    await expect(trigger).toContainText('white–blue');
    await expect(page.locator('[id^="autkMapLegend-"]')).toContainText('Berlin quarter surface area');
    await expect(page).toHaveURL(/variant=sequential/);
});

test('U17 hides and restores the same selected record', async ({ page }) => {
    await openExample(page, 'U17');
    const records = page.getByRole('switch', { name: 'Show records' });
    const row = page.locator('#plotBody tbody tr').first();
    const original = await row.elementHandle();
    const color = () => row.evaluate(node => getComputedStyle(node).backgroundColor);
    const unselected = await color();
    await row.click();
    await records.uncheck();
    await expect(page.locator('#plot')).toBeHidden();
    await records.check();
    await expect(row).toBeVisible();
    expect(await original.evaluate(node => node.isConnected)).toBe(true);
    expect(await color()).not.toBe(unselected);
    await narrow(page);
});

test('U18 moves Measure into overflow on small screens and preserves its value', async ({ page }) => {
    await openExample(page, 'U18');
    const measure = page.getByLabel('Measure', { exact: true });
    const original = await measure.elementHandle();
    const more = page.getByRole('button', { name: 'More filters' });
    await expect(more).toBeHidden();
    await narrow(page);
    await more.click();
    await page.getByRole('dialog', { name: 'More filters' }).getByLabel('Measure').selectOption('geometry');
    await expect(measure).toBeEnabled();
    await page.setViewportSize({ width: 1200, height: 900 });
    await expect(more).toBeHidden();
    await expect(measure).toBeVisible();
    await expect(measure).toHaveValue('geometry');
    expect(await original.evaluate(node => node.isConnected)).toBe(true);
});

test('U19 keeps the histogram brush when moving the chart', async ({ page }) => {
    await openExample(page, 'U19');
    const overlay = page.locator('#plotBody rect.overlay');
    await overlay.scrollIntoViewIfNeeded();
    const box = (await overlay.boundingBox())!;
    await page.mouse.move(box.x + 4, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 5 });
    await page.mouse.up();
    const selection = page.locator('#plotBody rect.selection');
    await expect(selection).toBeVisible();
    const width = await selection.getAttribute('width');
    await page.getByRole('button', { name: 'Chart first' }).click();
    await expect(page.locator('#app > #plot:first-child')).toBeVisible();
    await expect(selection).toHaveAttribute('width', width!);
    await narrow(page);
    await page.getByRole('button', { name: 'Map first' }).click();
    await expect(page.locator('#app > .map-panel:first-child')).toBeVisible();
    await expect(selection).toHaveAttribute('width', width!);
});

test('U21 compares grid cell counts after each heatmap update', async ({ page }) => {
    await openExample(page, 'U21');
    const grid = page.getByLabel('Grid resolution');
    const values = page.locator('.autk-comparison .autk-kpi-value');
    await expect(values).toHaveText(['3,600', '3,600', '0']);
    await grid.selectOption('fine');
    await expect(grid).toBeEnabled({ timeout: 30000 });
    await expect(values).toHaveText(['3,600', '14,400', '10,800']);
    await grid.selectOption('veryFine');
    await expect(grid).toBeEnabled({ timeout: 30000 });
    await expect(values).toHaveText(['3,600', '57,600', '54,000']);
    await narrow(page);
});
