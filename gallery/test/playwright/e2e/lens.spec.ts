import { test, expect } from '../test';

test('the lens moves with the pointer and comes back with its button', async ({ page }) => {
    await page.goto('/gallery/src/autk-map/lens.html');
    await expect(page.locator('#map-status')).toHaveText('Interactive map', { timeout: 60000 });
    const canvas = page.locator('.map-stage canvas').first();
    await canvas.scrollIntoViewIfNeeded();
    const box = (await canvas.boundingBox())!;
    const at = async (x: number, y: number) => {
        await page.mouse.move(box.x + x, box.y + y);
        return canvas.evaluate(element => element.style.cursor);
    };
    // The cursor says where the lens is: a hand over its inside, and the page's own beside it. This row crosses the
    // lens, whose upper side lies at the middle of the map.
    const row = 0.65 * box.height;
    const held = async () => {
        const columns: number[] = [];
        for (let x = 4; x < box.width; x += 8) if (await at(x, row) === 'grab') columns.push(x);
        return columns;
    };
    const before = await held();
    expect(before.length).toBeGreaterThan(4);
    const from = before[Math.floor(before.length / 2)]!;
    await at(from, row);
    await page.mouse.down();
    await page.mouse.move(box.x + from + 40, box.y + row, { steps: 4 });
    expect(await canvas.evaluate(element => element.style.cursor)).toBe('grabbing');
    await page.mouse.move(box.x + from + 80, box.y + row, { steps: 4 });
    await page.mouse.up();
    expect(await held()).toEqual(before.map(x => x + 80));

    await page.locator('#reset-lens').click();
    expect(await held()).toEqual(before);
});
