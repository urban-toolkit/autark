import { writeFile } from 'node:fs/promises';
import { relative, sep } from 'node:path';
import { expect, test } from '../test';

const path = '/gallery/src/autk-plot/plot01.html';

test('PLOT01 links district bars to their neighborhoods and keeps labels legible on resize', async ({ page }) => {
    await page.goto(path);
    await expect(page.locator('#map-status')).toHaveAttribute('data-state', 'ready', { timeout: 30000 });
    const bars = page.locator('#plotBody rect.autkMark');
    const note = page.locator('#plot .data-note');
    await expect(bars).toHaveCount(13);
    expect((await bars.first().boundingBox())!.width).toBeGreaterThan(24);
    expect((await bars.nth(11).boundingBox())!.height).toBeGreaterThan(350);

    // The Financial District is one of the neighborhoods that contribute to MN01.
    const canvas = page.locator('canvas').first();
    const financialDistrict = { position: { x: 217, y: 440 } };
    await canvas.hover(financialDistrict);
    await expect(note).toContainText('Financial District-Battery Park City · 3.0%');
    await canvas.click(financialDistrict);
    await page.mouse.move(0, 0);
    await expect(page.locator('#plotBody rect.autkPartial')).toHaveCount(1);
    await bars.first().hover();
    await expect(note).toHaveText('MN01 Financial District-Tribeca · 7.1%');
    await bars.first().click();
    await page.mouse.move(0, 0);
    await expect(page.locator('#plotBody rect.autkPartial')).toHaveCount(0);

    await page.setViewportSize({ width: 320, height: 800 });
    const labels = page.locator('#plotBody .x.axis .tick text');
    await expect(labels).toHaveText(['01', '02', '03', '04', '05', '06', '07', '08', '09', '10', '11', '12', '64']);
    await expect.poll(() => labels.evaluateAll(nodes => {
        const boxes = nodes.map(node => node.getBoundingClientRect());
        return boxes.every((box, i) => box.right <= innerWidth && box.left > (boxes[i - 1]?.right ?? 0));
    })).toBe(true);
});

test('PLOT01 copied example draws district shares without the map or Gallery controls', async ({ page }, info) => {
    await page.goto(path);
    const focus = await page.locator('.task-code').innerText();
    expect(focus.split('\n').length).toBeLessThanOrEqual(4);
    expect(focus).toContain('new AutkPlot(');
    await page.locator('details.example-source summary').click();
    const code = page.locator('details.example-source code');
    await expect(code).toContainText(focus);
    const host = info.outputPath('index.html');
    await writeFile(host, '<body><script type="module" src="./example.ts"></script></body>');
    await writeFile(info.outputPath('example.ts'), await code.innerText());
    await page.goto('/' + relative(process.cwd(), host).split(sep).join('/'));
    const bars = page.locator('rect.autkMark');
    await expect(bars).toHaveCount(13);
    const heights = await bars.evaluateAll(nodes => nodes.map(node => Number(node.getAttribute('height'))));
    const total = heights.reduce((sum, h) => sum + h, 0);
    expect(100 * heights[0] / total).toBeCloseTo(7.075, 3);
    expect(100 * heights[11] / total).toBeCloseTo(12.315, 3);
});
