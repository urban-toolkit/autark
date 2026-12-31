import { writeFile } from 'node:fs/promises';
import { relative, sep } from 'node:path';
import type { Locator, Page } from '@playwright/test';
import { test, expect, mapPixels } from '../test';

test.use({ hasTouch: true });

test('UI04 records a two-finger turn with a stationary center and constant distance', async ({ page }) => {
    await page.goto('/gallery/src/autk-ui/ui04.html');
    await expect(page.locator('#grid-host .autkBrush').first()).toBeAttached();
    const canvas = page.locator('#grid-host canvas').first();
    await canvas.scrollIntoViewIfNeeded();
    const box = (await canvas.boundingBox())!;
    const session = await page.context().newCDPSession(page);
    const pair = (dx: number, dy: number) => [-1, 1].map((sign, id) => ({
        id, x: box.x + box.width / 2 + sign * dx, y: box.y + box.height / 2 + sign * dy,
    }));
    await session.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: pair(50, 0) });
    await session.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: pair(40, 30) });
    await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await expect.poll(() => new URLSearchParams(new URL(page.url()).hash.slice(1)).get('cam')).toBeTruthy();
});

type Point = [number, number];
// The scatterplot spans 0–4 km² and 0–16 km. Start just inside the 2 km² and 10 km cutoffs.
async function swipe(page: Page, chart: Locator, from: Point = [0.51, 0.36], to: Point = [0.97, 0.02]) {
    const session = await page.context().newCDPSession(page);
    const box = (await chart.boundingBox())!;
    const point = (t: number) => [{
        x: box.x + box.width * (from[0] + (to[0] - from[0]) * t),
        y: box.y + box.height * (from[1] + (to[1] - from[1]) * t),
    }];
    await session.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: point(0) });
    for (let i = 1; i <= 8; i++) {
        await session.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: point(i / 8) });
    }
    await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await session.detach();
}

test('PLOT13 taps inspect each highlighted shape and only explicit framing moves the map after panning', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 800 });
    await page.goto('/gallery/src/autk-plot/plot13.html');
    await expect(page.locator('[data-example-status]')).toHaveAttribute('data-state', 'ready');
    const root = page.locator('#touch-charts');
    await root.evaluate(node => node.scrollIntoView());
    const canvas = root.locator('canvas');
    await expect(page.locator('[data-example-status]')).toBeHidden();
    const detail = root.locator('#shape-detail');
    const output = root.locator('output');
    const locations: Point[] = [[227, 70], [78, 195]]; // East Village and Financial District interiors
    const highlighted = async () => (await mapPixels(canvas, locations)).map(([r, , b]) => b - r > 100);
    await expect.poll(highlighted).toEqual([true, true]);
    await expect(detail).toContainText('13.81 km');
    await expect(detail).toContainText('6.85 km');
    await expect(detail).toHaveClass(/autk-panel-footer/);
    const header = root.locator('.autk-panel-header').first();
    expect((await detail.boundingBox())!.height).toBe((await header.boundingBox())!.height);
    expect((await detail.boundingBox())!.height).toBe(61); // 44 px touch control, two 8 px insets and a divider.
    expect(await detail.evaluate(node => node.scrollHeight <= node.clientHeight)).toBe(true);
    await canvas.tap({ position: { x: 227, y: 70 } });
    await expect(detail).toHaveText('East Village · 1.76 km² · 6.85 km perimeter');
    await expect(output).toHaveText('1 of 38 selected Compactness 0.47');
    await expect.poll(highlighted).toEqual([true, false]);
    await expect(root.locator('rect.autkPartial')).toHaveCount(1);
    await canvas.tap({ position: { x: 78, y: 195 } });
    await expect(detail).toHaveText('Financial District-Battery Park City · 1.79 km² · 13.81 km perimeter');
    await expect(output).toHaveText('1 of 38 selected Compactness 0.12');
    await expect.poll(highlighted).toEqual([false, true]);
    await swipe(page, canvas, [0.22, 0.65], [0.68, 0.65]);
    await expect.poll(highlighted).toEqual([false, false]);
    await expect(output).toHaveText('1 of 38 selected Compactness 0.12');
    await page.getByRole('button', { name: 'Compare', exact: true }).tap();
    await expect.poll(highlighted).toEqual([false, false]);
    await page.getByRole('button', { name: 'Fit selection' }).tap();
    await expect.poll(highlighted).toEqual([true, true]);
    await expect(output).toHaveText('2 of 38 selected Mean compactness 0.29');
});

test('PLOT13 keeps the same Manhattan selection through Scroll, resize and Clear', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 740 });
    await page.goto('/gallery/src/autk-plot/plot13.html');
    await expect(page.locator('[data-example-status]')).toHaveAttribute('data-state', 'ready');
    const root = page.locator('#touch-charts');
    const chart = root.locator('.autkBrush .overlay').first();
    const selected = root.locator('output');
    const rectangle = root.locator('.autkBrush .selection').first();
    await expect(root.locator('circle.autkMark')).toHaveCount(38);
    await expect(root.locator('rect.autkMark')).toHaveCount(10);
    await expect(root.locator('path.autkMark')).toHaveCount(38);
    const canvas = root.locator('canvas');
    await root.evaluate(node => node.scrollIntoView());
    // An unselected part of Lower Manhattan and the water to its west must stay put.
    const landmarks: Point[] = [[162, 129], [20, 129]];
    const before = await mapPixels(canvas, landmarks);
    expect(before[0]).not.toEqual(before[1]);
    await page.getByRole('button', { name: 'Brush', exact: true }).tap();
    await chart.evaluate(node => node.scrollIntoView({ block: 'center' }));
    const start = await page.evaluate(() => scrollY);
    await swipe(page, chart);
    // Central Park falls just short of 10 km. Lenox Hill falls just short of 2 km².
    const expected = '2 of 38 selected Mean compactness 0.23';
    await expect(selected).toHaveText(expected);
    await expect(root.locator('#shape-detail')).toHaveText('Area 2.43–2.76 km² · Perimeter 11.80–12.22 km');
    await expect(root.locator('rect.autkPartial')).toHaveCount(2);
    await expect(rectangle).toBeVisible();
    expect(await page.evaluate(() => scrollY)).toBe(start);
    await page.getByRole('button', { name: 'Scroll', exact: true }).tap();
    await chart.evaluate(node => node.scrollIntoView({ block: 'center' }));
    await swipe(page, chart, [0.25, 0.9], [0.25, 0.1]);
    await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(start);
    await expect(selected).toHaveText(expected);
    await root.evaluate(node => node.scrollIntoView());
    expect(await mapPixels(canvas, landmarks)).toEqual(before);
    await page.getByRole('button', { name: 'Fit all' }).tap();
    await expect.poll(() => mapPixels(canvas, landmarks)).not.toEqual(before);
    await page.setViewportSize({ width: 320, height: 740 });
    await expect(rectangle).toBeVisible();
    await expect(selected).toHaveText(expected);
    // Plot schedules its resize on the frame after ResizeObserver fires.
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
    await page.getByRole('button', { name: 'Clear', exact: true }).tap();
    await expect(selected).toContainText('0 of 38 selected');
    await expect(rectangle).toBeHidden();
    await expect(root.locator('rect.autkPartial')).toHaveCount(0);
});

test('PLOT13 links area bins and compactness brushes back to neighborhood points', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 800 });
    await page.goto('/gallery/src/autk-plot/plot13.html');
    const root = page.locator('#touch-charts');
    await page.getByRole('button', { name: 'Brush', exact: true }).tap();
    await page.getByRole('button', { name: 'Clear', exact: true }).tap();
    const points = root.locator('circle.autkMark');
    const base = await points.first().evaluate(point => getComputedStyle(point).fill);
    const selected = () => points.evaluateAll((nodes, fill) =>
        nodes.filter(node => getComputedStyle(node).fill !== fill).length, base);
    const area = root.locator('.autk-panel').filter({ hasText: 'Neighborhoods by area' }).locator('.overlay');
    await area.evaluate(node => node.scrollIntoView({ block: 'center' }));
    await swipe(page, area, [0.235, 0.5], [0.355, 0.5]);
    await expect(root.locator('output strong')).toHaveText('17 of 38 selected');
    await expect.poll(selected).toBe(17);
    await page.getByRole('button', { name: 'Clear', exact: true }).tap();
    const compactness = root.locator('[autkBrushId="compactness"] .overlay');
    await compactness.evaluate(node => node.scrollIntoView({ block: 'center' }));
    await swipe(page, compactness, [0.5, 0.79], [0.5, 0.99]);
    await expect(root.locator('output strong')).toHaveText('5 of 38 selected');
    await expect(root.locator('output span')).toHaveText('Mean compactness 0.16');
    await expect.poll(selected).toBe(5);
});

test('PLOT13 copy switches touch brushing on one standalone scatterplot', async ({ page }, info) => {
    await page.setViewportSize({ width: 390, height: 740 });
    await page.goto('/gallery/src/autk-plot/plot13.html');
    await page.getByText('Minimal runnable example').click();
    const code = page.locator('.example-source code');
    await expect(code).toContainText(await page.locator('.task-code').innerText());
    const host = info.outputPath('index.html');
    await writeFile(host, '<body><script type="module" src="./example.ts"></script></body>');
    await writeFile(info.outputPath('example.ts'), await code.innerText());
    await page.goto('/' + relative(process.cwd(), host).split(sep).join('/'));
    await expect(page.locator('circle.autkMark')).toHaveCount(38);
    const brush = page.getByRole('checkbox', { name: 'Brush by touch' });
    const overlay = page.locator('.autkBrush .overlay');
    const rectangle = page.locator('.autkBrush .selection');
    await swipe(page, overlay, [0.25, 0.9], [0.25, 0.1]);
    await expect(rectangle).toBeHidden();
    await brush.tap();
    await swipe(page, overlay);
    await expect(rectangle).toBeVisible();
    await brush.tap();
    await expect(brush).not.toBeChecked();
    await expect(rectangle).toBeVisible();
});
