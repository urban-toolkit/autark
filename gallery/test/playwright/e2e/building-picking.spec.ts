import { writeFile } from 'node:fs/promises';
import { relative, sep } from 'node:path';
import type { AutkMap } from '@urban-toolkit/autk-map';
import { expect, test } from '../test';

const path = '/gallery/src/autk-map/map04.html';

test('MAP04 selects buildings with one click and keeps reported and estimated heights separate', async ({ page }) => {
    await page.setViewportSize({ width: 1200, height: 900 });
    await page.goto(path);
    await expect(page.locator('#map-status')).toHaveText('Interactive map', { timeout: 30000 });
    await expect(page.locator('.map-stage')).toHaveAttribute('aria-busy', 'false');
    const canvas = page.locator('canvas').first();
    const tooltip = page.getByRole('tooltip');
    const clear = page.getByRole('button', { name: 'Clear selection' });
    await expect(clear).toBeDisabled();

    // Inside the hospital (8 levels) and Battery Maritime Building (6 parts) in the bundled OSM extract.
    const hospital = { position: { x: 558, y: 147 } };
    const terminal = { position: { x: 380, y: 466 } };
    await canvas.hover(hospital);
    await expect(tooltip).toContainText('Lower Manhattan Hospital');
    await expect(tooltip).toContainText('27.2 m · Estimated from floors');
    await canvas.click(hospital);
    await expect(page.locator('#agg-estimated')).toHaveText('1');
    await expect(page.locator('#agg-reported')).toHaveText('0');

    await canvas.hover(terminal);
    await expect(tooltip).toContainText('Battery Maritime Building');
    await expect(tooltip).toContainText('29.0 m · Reported height');
    await canvas.click(terminal);
    await expect(page.locator('#info-title')).toHaveText('2 buildings');
    await expect(page.locator('#agg-reported')).toHaveText('1');
    await expect(page.locator('#agg-tallest')).toHaveText('29.0 m');
    await expect(page.locator('#agg-average')).toHaveText('28.1 m');
    await canvas.click(hospital);
    await expect(page.locator('#agg-estimated')).toHaveText('0');
    await expect(page.locator('#agg-average')).toHaveText('29.0 m');

    for (const width of [1200, 320]) {
        await page.setViewportSize({ width, height: 900 });
        const overflow = await page.locator('aside :is(h3, p, dt, dd, button)').evaluateAll(elements =>
            elements.filter(e => e.scrollWidth > e.clientWidth || e.scrollHeight > e.clientHeight).map(e => e.textContent));
        expect(overflow).toEqual([]);
    }
    await clear.click();
    await expect(clear).toBeDisabled();
    await expect(page.locator('#info-title')).toHaveText('No buildings selected');
    await expect(page.locator('#agg-reported')).toHaveText('0');
    await expect(page.locator('#agg-average')).toHaveText('—');
});

test('MAP04 copied program resolves selected feature IDs on the first click', async ({ page }, info) => {
    await page.goto(path);
    await expect(page.locator('#map-status')).toHaveAttribute('data-state', 'ready', { timeout: 30000 });
    await page.locator('details.example-source summary').click();
    const code = page.locator('details.example-source code');
    await expect(code).toContainText("pickOn: 'click'");
    const focus = await page.locator('.task-code').innerText();
    expect(focus).toMatch(/^map\.events\.on\(MapEvent\.CLICK,/);
    const program = await code.innerText();
    expect(program).toContain(focus);
    expect(program).not.toMatch(/summarizeHeights|resolveBuildingParts|showUi/);
    const host = info.outputPath('index.html');
    await writeFile(host, '<style>body{margin:0}canvas{width:100vw;height:100vh}</style><canvas></canvas>');
    await writeFile(info.outputPath('example.ts'), program + '\nexport { map };');
    await page.goto('/' + relative(process.cwd(), host).split(sep).join('/'));
    const point = await page.evaluate(async () => {
        const url = new URL('example.ts', location.href).href;
        const { map }: { map: AutkMap } = await import(url);
        return map.lonLatToScreen(-74.004963, 40.710308)!;
    });
    async function clickBuilding() {
        const output = page.waitForEvent('console', message => message.text().startsWith('Selected buildings'));
        await page.mouse.click(...point);
        return (await output).args()[1].jsonValue();
    }
    expect(await clickBuilding()).toMatchObject([{
        autkId: expect.any(Number),
        properties: { name: expect.stringContaining('Lower Manhattan Hospital') },
    }]);
    expect(await clickBuilding()).toEqual([]);
});
