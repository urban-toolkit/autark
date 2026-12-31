import type { AutkMap } from '@urban-toolkit/autk-map';
import { writeFile } from 'node:fs/promises';
import { relative, resolve, sep } from 'node:path';
import ts from 'typescript';
import { examples } from '../../../catalog';
import { expect, test } from '../test';

// Exercise each module by default. A focused run can audit any catalog entry.
const requested = process.env.AUTK_GALLERY_EXAMPLE?.trim().toUpperCase();
const ids = requested === 'UI' ? examples.filter(e => e.modules[0] === 'autk-ui').map(e => e.id)
    : requested ? [requested] : ['DB01', 'COMPUTE01', 'COMPUTE02', 'COMPUTE03', 'COMPUTE04', 'COMPUTE05', 'COMPUTE06', 'COMPUTE07', 'COMPUTE08', 'COMPUTE09', 'COMPUTE10', 'COMPUTE11', 'COMPUTE12', 'COMPUTE13', 'COMPUTE14', 'COMPUTE15', 'COMPUTE16', 'COMPUTE17', 'MAP01', 'MAP19', 'MAP20', 'MAP21', 'PLOT03', 'UI01', 'UI02', 'UI05'];

for (const id of ids) {
    test(`${id} runs the displayed TypeScript outside the Gallery`, async ({ page }, info) => {
        const example = examples.find(item => item.id === id);
        if (!example) throw new Error(`Unknown Gallery code ${id}`);
        const errors: string[] = [];
        page.on('pageerror', error => errors.push(error.message));
        await page.goto('/gallery/' + example.path);
        await expect(page.locator('.introduction .example-code')).toHaveText(id);
        const status = page.locator('[data-example-status]').first();
        if (await status.count()) {
            await expect(status).toHaveAttribute('data-state', /^(ready|error)$/, { timeout: 30000 });
            await expect(status).toHaveAttribute('data-state', 'ready');
        }

        for (const width of [1200, 390]) {
            await page.setViewportSize({ width, height: 900 });
            await expect.soft.poll(() => page.evaluate(() => {
                const panels = document.querySelectorAll('#app .panel-header, #app .panel-footer, #app .data-note, .autk-ui-root .autk-panel-header, .autk-ui-root .autk-panel-footer');
                const clipped = [...panels].filter(el => el.scrollWidth > el.clientWidth + 1 ||
                    el.scrollHeight > el.clientHeight + 1 || el.getBoundingClientRect().right > innerWidth + 1);
                return clipped.map(el => el.textContent?.trim());
            }), { message: `Clipped panel text at ${width}px` }).toEqual([]);
        }
        if (example.modules.includes('autk-ui')) {
            const controls = page.locator('.autk-ui-root :is(button, input, select):visible');
            const loose = await controls.evaluateAll(items => items.filter(item =>
                !item.closest('.autk-panel, .autk-bar, .autk-workspace-panel, .autk-drawer, .autk-grid-layout'),
            ).map(item => item.getAttribute('aria-label') ?? item.textContent));
            expect(loose).toEqual([]);
        }
        // The standalone page loads the UI package without either Gallery stylesheet.
        const toolbarStyle = () => page.locator('.autk-bar').first().evaluate(element => {
            const style = getComputedStyle(element);
            return [style.backgroundColor, style.border, style.borderRadius, style.boxShadow, style.padding, style.gap];
        });
        const liveToolbar = id === 'UI01' || id === 'UI05' ? await toolbarStyle() : undefined;
        const focus = await page.locator('.task-code').innerText();
        expect(focus.trim()).not.toBe('');
        const summary = page.locator('details.example-source summary');
        await summary.click();
        const code = page.locator('details.example-source code');
        await expect(code).toHaveText(/\S/);
        const source = await code.innerText();
        await expect(summary).toHaveText('Minimal runnable example');
        if (example.modules[0] !== 'autk-ui') {
            expect.soft(focus).not.toMatch(/\bdocument\.|\bexampleVariant\b/);
            expect.soft(source).not.toMatch(/\b(?:exampleVariant|runExample|onExampleDispose)\b|\[data-example-status\]/);
        }

        const script = info.outputPath('example.ts');
        const lensMap = ['MAP19', 'MAP20', 'MAP21'].includes(id);
        await writeFile(script, lensMap ? source + '\nexport { map };' : source);
        const program = ts.createProgram([script, resolve('gallery/src/vite-env.d.ts')], {
            strict: true, skipLibCheck: true, noEmit: true, target: ts.ScriptTarget.ES2022,
            module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler,
        });
        const diagnostics = ts.getPreEmitDiagnostics(program).map(d => ({
            line: d.file && d.start !== undefined ? d.file.getLineAndCharacterOfPosition(d.start).line + 1 : undefined,
            message: ts.flattenDiagnosticMessageText(d.messageText, '\n'),
        }));
        expect.soft(diagnostics).toEqual([]);

        // Keep the host empty except for the bare canvas expected by map snippets.
        const host = info.outputPath('index.html');
        const needsCanvas = example.modules[0] !== 'autk-ui' &&
            /document\.querySelector(?:<HTMLCanvasElement>)?\(\s*['"]canvas['"]\s*\)/.test(source);
        const canvas = needsCanvas ? '<canvas width="960" height="540"></canvas>' : '';
        await writeFile(host, `<!doctype html><body>${canvas}</body>`);
        await page.setViewportSize({ width: 1200, height: 900 });
        await page.goto('/' + relative(process.cwd(), host).split(sep).join('/'));
        const pharmacy = id === 'COMPUTE16' ? page.waitForEvent('console', message =>
            message.type() === 'log' && message.text().startsWith('Meters to nearest pharmacy')) : undefined;
        const density = id === 'COMPUTE15' ? page.waitForEvent('console', message =>
            message.type() === 'log' && message.text().startsWith('Density per km²')) : undefined;
        const moran = id === 'COMPUTE14' ? page.waitForEvent('console', message =>
            message.type() === 'log' && message.text().startsWith('Global Moran’s I')) : undefined;
        const similarity = id === 'COMPUTE13' ? page.waitForEvent('console', message =>
            message.type() === 'log' && message.text().startsWith('11373 and 11225 vs 11205')) : undefined;
        const table = ['COMPUTE09', 'COMPUTE10', 'COMPUTE11', 'COMPUTE12', 'COMPUTE17'].includes(id) ? page.waitForEvent('console', message => message.type() === 'table') : undefined;
        const comparison = await page.evaluate(async inspect => {
            const program = await import(new URL('example.ts', location.href).href);
            if (!inspect) return;
            const map: AutkMap = program.map;
            return { order: map.getLayerOrder(), lenses: map.lenses.list().map(lens => lens.id) };
        }, lensMap);
        if (id === 'MAP19') {
            expect(comparison?.lenses).toEqual(['area']);
            expect(comparison?.order.slice(-2)).toEqual(['population', 'land_cover']);
            expect(comparison?.order.slice(0, -2)).toEqual(expect.arrayContaining(['table_osm_surface', 'table_osm_water', 'table_osm_roads']));
        }
        if (id === 'MAP20') {
            expect(comparison?.lenses).toEqual(['Red', 'Near infrared']);
            expect(comparison?.order).toEqual(['land', 'parks', 'water', 'streets', 'Red', 'Near infrared']);
        }
        if (id === 'MAP21') expect(comparison?.lenses).toEqual(['block']);
        if (liveToolbar) expect(await toolbarStyle()).toEqual(liveToolbar);
        if (id === 'UI06') {
            await expect(page.getByText('4,465 trips', { exact: true })).toBeVisible();
            await page.getByRole('button', { name: 'Drop-offs' }).click();
            await expect(page.getByText('4,474 trips', { exact: true })).toBeVisible();
        }
        if (table && id === 'COMPUTE17') {
            expect(focus).toContain("algorithm: 'logistic-regression'");
            expect(focus).toContain("output: 'probability'");
            expect(focus.trim().split('\n').length).toBeLessThanOrEqual(4);
            expect(source).not.toMatch(/document\.|AutkMap|AutkPlot|registerAlgorithm/);
            const rows = await (await table).args()[0].jsonValue() as { actual: number; probability: number }[];
            expect(rows.map(r => r.actual)).toEqual([0, 0, 0, 0, 1]);
            // Double-precision Newton fit with unit L2 penalty, holding out the first five rides.
            const expected = [0.045514, 0.173927, 0.146587, 0.045317, 0.871556];
            rows.forEach((r, i) => expect(r.probability).toBeCloseTo(expected[i], 4));
        } else if (pharmacy) {
            expect(focus.trim().split('\n').length).toBeLessThanOrEqual(4);
            expect(focus).toContain("algorithm: 'multi-source-shortest-path'");
            expect(source).not.toMatch(/document\.|AutkMap|study\(|signal|bridge/);
            expect(await (await pharmacy).args()[1].jsonValue()).toBeCloseTo(815.273, 2);
        } else if (density) {
            expect(focus.trim()).toBe('const density = await gpu.kernelDensity(queries, samples, 200);');
            expect(source).not.toMatch(/document\.|AutkMap|study\(|signal/);
            const estimates = await (await density).args()[1].jsonValue() as number[];
            // CPU Gaussian sums at the first two pickup locations, in probability per km².
            expect(estimates).toHaveLength(2);
            expect(estimates[0]).toBeCloseTo(0.05722218, 6);
            expect(estimates[1]).toBeCloseTo(0.06838887, 6);
        } else if (moran) {
            expect(focus).toContain("algorithm: 'moran-i'");
            expect(focus).toContain('weights: { neighbors }');
            expect(focus.trim().split('\n').length).toBeLessThanOrEqual(4);
            expect(source).not.toMatch(/document\.|AutkMap|AutkPlot|registerAlgorithm|csvParse/);
            expect(await (await moran).args()[1].jsonValue()).toBeCloseTo(0.72038856, 6);
        } else if (similarity) {
            expect(focus).toContain('gpu.multiply(');
            expect(focus).toContain('gpu.transpose(reference)');
            expect(focus.trim().split('\n').length).toBeLessThanOrEqual(4);
            expect(source).not.toMatch(/document\.|AutkMap|AutkPlot|csvParse/);
            const scores = await (await similarity).args()[1].jsonValue() as number[];
            expect(scores[0]).toBeCloseTo(0.906117, 5);
            expect(scores[1]).toBeCloseTo(0.287923, 5);
        } else if (table && id === 'COMPUTE12') {
            expect(focus).toContain('scene.createFeatureCounts(gpu)');
            expect(focus).toContain("type: 'target'");
            expect(focus.trim().split('\n').length).toBeLessThanOrEqual(4);
            expect(source).not.toMatch(/document\.|AutkMap|AutkDb|ComputeRender/);
            const rows = await (await table).args()[0].jsonValue() as { autkId: number; value: number }[];
            expect(new Set(rows.map(r => r.autkId)).size).toBe(4);
            // Independent segment/wall intersections for the 28 Fletcher Street rays.
            expect(rows.map(r => r.value).sort((a, b) => a - b)).toEqual([7, 7, 9, 10]);
        } else if (table && id === 'COMPUTE11') {
            expect(focus).toContain("type: 'feature-set'");
            expect(focus).toContain('members');
            expect(focus.trim().split('\n').length).toBeLessThanOrEqual(4);
            expect(source).not.toMatch(/document\.|AutkMap|AutkPlot|choice\(/);
            const rows = await (await table).args()[0].jsonValue() as { start: number; meanMinutes: number }[];
            expect(rows.map(row => row.start)).toEqual([6, 7]);
            expect(rows[0].meanMinutes).toBeCloseTo(55.72, 2);
            expect(rows[1].meanMinutes).toBeCloseTo(55.04, 2);
        } else if (table && id === 'COMPUTE10') {
            expect(focus).toContain('engine.fit(');
            expect(focus).toContain('model.predict(testing)');
            expect(focus).not.toMatch(/signal|gpgpuPipeline|descriptive-statistics/);
            expect(source).not.toMatch(/document\.|AutkMap|AutkPlot/);
            const rows = await (await table).args()[0].jsonValue() as { fare: number; estimate: number }[];
            expect(rows.map(row => row.fare)).toEqual([5, 10.5, 9, 4, 16.5]);
            // CPU regression on the other 14,992 rides.
            const expected = [5.52535, 11.30033, 8.87962, 4.25529, 16.13091];
            rows.forEach((row, i) => expect(row.estimate).toBeCloseTo(expected[i], 3));
        } else if (table) {
            expect(focus).toContain('engine.pipeline(');
            expect(focus.trim().split('\n').length).toBeLessThanOrEqual(4);
            expect(source).not.toMatch(/document\.|AutkMap|AutkPlot|registerAlgorithm/);
            const rows = await (await table).args()[0].jsonValue() as { minutes: number; fare: number; cluster: number }[];
            expect(rows[0].minutes).toBeCloseTo(275 / 60);
            expect(rows[0].fare).toBe(5);
            expect(new Set(rows.map(row => row.cluster)).size).toBeGreaterThan(1);
            expect(rows.every(row => [0, 1, 2, 3].includes(row.cluster))).toBe(true);
        }
        expect(errors).toEqual([]);
    });
}
