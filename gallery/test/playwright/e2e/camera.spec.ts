import { writeFile } from 'node:fs/promises';
import { relative, sep } from 'node:path';
import type { AutkMap } from '@urban-toolkit/autk-map';
import ts from 'typescript';
import { expect, test } from '../test';

const path = '/gallery/src/autk-map/map06.html';

test('MAP06 completes the camera tour and can replay it', async ({ page }) => {
    await page.clock.install();
    await page.goto(path);
    const status = page.locator('#map-status');
    const replay = page.getByRole('button', { name: 'Replay tour' });
    await expect(status).toHaveText('Street-level drive', { timeout: 30000 });
    await expect(replay).toBeDisabled();
    await page.clock.fastForward(43000);
    await expect(status).toHaveText('Turning to the skyline');
    await page.clock.fastForward(8000);
    await expect(status).toHaveText('Rising and tilting');
    await page.clock.fastForward(20000);
    await expect(status).toHaveText('Overview · Replay available');
    await replay.click();
    await expect(status).toHaveText('Street-level drive');
});

test('MAP06 copied program type-checks and zooms in on Manhattan', async ({ page }, info) => {
    await page.goto(path);
    await expect(page.locator('.task-code')).toHaveText('map.camera.resetCamera(up, lookAt, eye);');
    await page.locator('details.example-source summary').click();
    const code = page.locator('details.example-source code');
    await expect(code).toContainText('map.camera.resetCamera(');
    await expect(code).not.toContainText('AutkDb');
    const source = await code.innerText();
    const host = info.outputPath('index.html');
    const script = info.outputPath('example.ts');
    await writeFile(host, '<canvas width="960" height="540"></canvas>');
    await writeFile(script, source + '\nexport { map };');
    const program = ts.createProgram([script], {
        strict: true, skipLibCheck: true, noEmit: true, target: ts.ScriptTarget.ES2022,
        module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler,
    });
    expect(ts.getPreEmitDiagnostics(program).map(d => ts.flattenDiagnosticMessageText(d.messageText, '\n'))).toEqual([]);

    await page.goto('/' + relative(process.cwd(), host).split(sep).join('/'));
    const app = await page.evaluateHandle(async () => {
        const url = new URL('example.ts', location.href).href;
        const { map }: { map: AutkMap } = await import(url);
        return { map, initial: map.camera.getEye() };
    });
    const [x, y, height] = await app.evaluate(({ initial }) => initial);
    expect(height).toBeGreaterThan(0);
    await expect.poll(() => app.evaluate(({ map }) => map.camera.getEye())).toEqual([x, y, height / 2]);
});
