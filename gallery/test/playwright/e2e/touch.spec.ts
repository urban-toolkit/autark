import { test, expect } from '../test';

test.use({ hasTouch: true });

test('U06 records a two-finger turn with a stationary center and constant distance', async ({ page }) => {
    await page.goto('/gallery/src/autk-ui/grid-workspace.html');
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

test('P13 exposes the lesson and keeps a brush when returning to Scroll', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 740 });
    await page.goto('/gallery/src/autk-plot/touch-charts.html');
    await expect(page.locator('[data-example-status]')).toHaveAttribute('data-state', 'ready');
    await expect(page.locator('.example-learning h2').first()).toHaveText('API in focus');
    await page.getByText('Minimal runnable example').click();
    await expect(page.locator('.example-source code')).toContainText('mountTouchCharts(host)');
    const session = await page.context().newCDPSession(page);
    const chart = page.locator('#touch-charts .autkBrush .overlay').first();
    const output = page.locator('#touch-charts output');
    const swipe = async () => {
        const box = (await chart.boundingBox())!;
        const point = (y: number) => [{ x: box.x + box.width * (0.75 - y / 2), y: box.y + box.height * y }];
        await session.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: point(0.9) });
        for (let i = 8; i > 0; i--) {
            await session.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: point(i / 10) });
        }
        await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    };
    await page.locator('#touch-charts').evaluate(node => node.scrollIntoView());
    await page.getByRole('button', { name: 'Brush', exact: true }).tap();
    const start = await page.evaluate(() => scrollY);
    await swipe();
    await expect(output).toContainText('Street numbers');
    expect(await page.evaluate(() => scrollY)).toBe(start);
    const selected = await output.textContent();
    await page.getByRole('button', { name: 'Scroll', exact: true }).tap();
    await swipe();
    await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(start);
    await expect(output).toHaveText(selected!);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});
