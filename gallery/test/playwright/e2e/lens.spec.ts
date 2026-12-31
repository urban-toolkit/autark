import { test, expect, mapPixels } from '../test';

test('the lens moves with the pointer and comes back with its button', async ({ page }) => {
    await page.goto('/gallery/src/autk-map/map19.html');
    await expect(page.locator('#map-status')).toHaveAttribute('data-state', 'ready', { timeout: 60000 });
    const canvas = page.locator('.map-stage canvas').first();
    await canvas.scrollIntoViewIfNeeded();
    const box = (await canvas.boundingBox())!;
    const at = async (x: number, y: number) => {
        await page.mouse.move(box.x + x, box.y + y);
        return canvas.evaluate(element => element.style.cursor);
    };
    // A hand cursor identifies the movable interior along this row.
    const row = 0.65 * box.height;
    const held = async () => {
        const columns: number[] = [];
        for (let x = 4; x < box.width; x += 8) if (await at(x, row) === 'grab') columns.push(x);
        return columns;
    };
    const opacity = page.locator('#opacity');
    await opacity.press('Home');
    const [land, river] = await mapPixels(canvas, [[392, 260], [960, 350]]);
    expect(land[0]).toBeGreaterThan(220);
    expect(river[2]).toBeGreaterThan(river[0] + 40);
    await opacity.press('End');
    const [park, urban] = await mapPixels(canvas, [[392, 260], [620, 268]]);
    // The bundled CORINE crop encodes green urban areas in pink and continuous urban fabric in red.
    expect(park[2]).toBeGreaterThan(220);
    expect(park[1]).toBeLessThan(200);
    expect(urban[0]).toBeGreaterThan(urban[1] + 100);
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
    await expect(opacity).toHaveValue('0.8');
});

test('the old Lisbon link preserves parameters and keyboard edits reset', async ({ page }) => {
    await page.goto('/gallery/src/autk-map/lens.html?variant=land#main');
    await expect(page).toHaveURL(/map19\.html\?variant=land#main$/);
    await expect(page.locator('#map-status')).toHaveAttribute('data-state', 'ready', { timeout: 30000 });
    const canvas = page.locator('.map-stage canvas').first();
    await canvas.focus();
    const state = page.locator('#lens-state');
    for (const key of ['l', 'ArrowRight', 'Escape']) await canvas.press(key);
    await expect(state).toHaveText(/Frame/);
    const initial = await state.textContent();
    for (const key of ['l', 'ArrowRight', 'Enter']) await canvas.press(key);
    await expect(state).not.toHaveText(initial!);
    await page.locator('#reset-lens').click();
    await expect(state).toHaveText(/restored/);
});

test('MAP20 swaps the signal over the same lawn and exposes the vector park and reservoir', async ({ page }) => {
    const errors: string[] = [];
    page.on('console', message => {
        if (message.text().includes('failed to load:')) errors.push(message.text());
    });
    await page.goto('/gallery/src/autk-map/map20.html');
    await expect(page.locator('#map-status')).toHaveAttribute('data-state', 'ready', { timeout: 30000 });
    const canvas = page.locator('.map-stage canvas').first();
    const opacity = page.locator('#opacity');
    const read = () => mapPixels(canvas, [[598, 279], [653, 187]]);
    await opacity.press('Home');
    const [park, water] = await read();
    expect(park[1]).toBeGreaterThan(park[2]);
    expect(water[2]).toBeGreaterThan(water[1]);
    await opacity.press('End');
    await expect.poll(async () => {
        const [lawn, lake] = await read();
        return lawn[1] - lake[1];
    }).toBeGreaterThan(70);
    const infrared = await read();
    await page.locator('#swap').click();
    const red = await read();
    expect(red[0][1]).toBeLessThan(infrared[0][1] - 60);
    await page.locator('#swap').click();
    expect(await read()).toEqual(infrared);
    await page.locator('#reset-lens').click();
    await expect(opacity).toHaveValue('0.8');
    expect(errors).toEqual([]);
});

test('retired lens links preserve the query and fragment', async ({ page }) => {
    for (const [from, to] of [[22, 20], [23, 21]]) {
        await page.goto('/gallery/src/autk-map/map' + from + '.html?view=saved#main');
        await expect(page).toHaveURL(new RegExp('map' + to + '\\.html\\?view=saved#main$'));
        await expect(page.locator('#map-status')).toHaveAttribute('data-state', 'ready', { timeout: 30000 });
    }
});

test('MAP19 accepts a drawn region and rejects a self-intersection', async ({ page }) => {
    await page.goto('/gallery/src/autk-map/map19.html');
    await expect(page.locator('#map-status')).toHaveAttribute('data-state', 'ready', { timeout: 30000 });
    const canvas = page.locator('.map-stage canvas').first();
    await page.selectOption('#shape', 'circle');
    await expect(page.locator('#lens-state')).toHaveText('Radius 1000 m');
    await expect(page.locator('.task-code')).toContainText('radius: 1000');
    await page.selectOption('#shape', 'polygon');
    await expect(page.locator('.task-code')).toContainText("type: 'Polygon'");
    await page.locator('#draw').click();
    await page.keyboard.press('Escape');
    await expect(page.locator('#draw')).toHaveText('Draw area');
    const draw = async (indices: number[]) => {
        await page.locator('#draw').click();
        const box = (await canvas.boundingBox())!;
        const points = [[0.3, 0.3], [0.7, 0.3], [0.7, 0.7], [0.3, 0.7]];
        for (const i of indices) {
            const [x, y] = points[i];
            await page.mouse.click(box.x + x * box.width, box.y + y * box.height);
        }
    };
    await draw([0, 1, 2, 3, 0]);
    await expect(page.locator('#lens-state')).toHaveText('Study area updated.');
    await draw([0, 2, 1, 3, 0]);
    await expect(page.locator('#lens-state')).toContainText('without crossing edges');
    await page.locator('#reset-lens').click();
    await expect(page.locator('#lens-state')).toContainText('restored');
});

test('MAP21 explains each building rule and updates the runnable example', async ({ page }) => {
    await page.goto('/gallery/src/autk-map/map21.html');
    await expect(page.locator('#map-status')).toHaveAttribute('data-state', 'ready', { timeout: 45000 });
    await page.locator('.example-source summary').click();
    const code = page.locator('.example-source code');
    for (const [value, help] of [['contains', 'all its parts'], ['centroid', 'area-weighted'], ['clip', 'clipped']]) {
        await page.locator('#mode').selectOption(value);
        await expect(page.locator('#map-help')).toContainText(help);
        await expect(code).toContainText(value === 'clip' ? "lensMode: 'clip'" : "lensCriterion: '" + value + "'");
    }
    await page.locator('#reset-lens').click();
    await expect(code).toContainText("lensCriterion: 'intersects'");
});
