import { writeFile } from 'node:fs/promises';
import { relative, sep } from 'node:path';
import type { AutkMap } from '@urban-toolkit/autk-map';
import type { AutkId } from '@urban-toolkit/autk-core';
import { expect, test } from '../test';

test('MAP05 restores buildings before the next single click on the page and in the minimal example', async ({ page }, info) => {
    await page.setViewportSize({ width: 1200, height: 900 });
    await page.goto('/gallery/src/autk-map/map05.html');
    const status = page.locator('#map-status');
    await expect(status).toHaveAttribute('data-state', 'ready', { timeout: 30000 });
    await expect(page.locator('#map-help')).toContainText('Click to select');
    const canvas = page.locator('canvas').first();
    const hide = page.getByRole('button', { name: 'Hide selected' });
    const restore = page.getByRole('button', { name: 'Restore all' });

    // Interior points of the World Trade Center and the Boston South U.S. Postal Annex.
    const first = { position: { x: 773, y: 352 } };
    const second = { position: { x: 631, y: 382 } };
    await expect(status).toHaveText('Interactive map', { timeout: 30000 });
    await expect(hide).toBeDisabled();
    await expect(restore).toBeDisabled();
    await canvas.click(first);
    await hide.click();
    await expect(status).toHaveText('1 building hidden');
    await expect(hide).toBeDisabled();
    await restore.click();
    await expect(restore).toBeDisabled();
    await expect(status).toHaveText('Interactive map');

    await canvas.click(second);
    await hide.click();
    await expect(status).toHaveText('1 building hidden');
    // The first building must still be visible and pickable after hiding the second.
    await canvas.click(first);
    await hide.click();
    await expect(status).toHaveText('2 buildings hidden');
    await restore.click();
    await expect(status).toHaveText('Interactive map');
    await expect(hide).toBeDisabled();

    await page.locator('details.example-source summary').click();
    const code = page.locator('details.example-source code');
    await expect(page.locator('.task-code')).toHaveText("map.setSkipped('buildings', ids);\nmap.setSkipped('buildings', []);");
    await expect(code).toContainText('new Set<AutkId>()');
    await expect(code).not.toContainText('createElement');
    const host = info.outputPath('index.html');
    await writeFile(host, '<style>body{margin:0}canvas{display:block;width:100vw;height:85vh}</style><canvas></canvas>');
    await writeFile(info.outputPath('example.ts'), await code.innerText() + '\nexport { map, hidden };');
    await page.goto('/' + relative(process.cwd(), host).split(sep).join('/'));
    const app = await page.evaluateHandle(async () => {
        const url = new URL('example.ts', location.href).href;
        const { map, hidden }: { map: AutkMap; hidden: Set<AutkId> } = await import(url);
        return { map, hidden };
    });

    await expect(restore).toHaveCount(0);
    async function pick(lon: number, lat: number) {
        const [x, y] = await app.evaluate(({ map }, [lon, lat]) => map.lonLatToScreen(lon, lat)!, [lon, lat]);
        await canvas.click({ position: { x, y } });
    }
    const clickHarbor = () => pick(-71.037, 42.36);
    const hiddenIds = () => app.evaluate(({ hidden }) => [...hidden]);
    await pick(-71.04039, 42.35157);
    await expect.poll(hiddenIds).toHaveLength(1);
    const original = await hiddenIds();
    await clickHarbor();
    await expect.poll(hiddenIds).toEqual([]);
    await pick(-71.05507, 42.34924);
    await expect.poll(hiddenIds).toHaveLength(1);
    expect(await hiddenIds()).not.toEqual(original);
    await pick(-71.04039, 42.35157);
    await expect.poll(hiddenIds).toHaveLength(2);
    expect(await hiddenIds()).toEqual(expect.arrayContaining(original));
    await clickHarbor();
    await expect.poll(hiddenIds).toEqual([]);
});
