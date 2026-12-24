import { test, expect, type Locator } from '@playwright/test';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

declare global {
    interface Window {
        urbane: {
            neighs: { features: { autkId: number }[] };
            state: { selected: number[]; level: string };
            db: { getLayer(name: string): Promise<{ features: unknown[] }> };
        };
    }
}

async function visibleGeometry(canvas: Locator) {
    // Exclude the controls and branding. A successful cell can still render a blank map.
    const image = await canvas.screenshot();
    return canvas.evaluate(async (_, data) => {
        const bitmap = await createImageBitmap(await (await fetch('data:image/png;base64,' + data)).blob());
        const surface = document.createElement('canvas');
        surface.width = bitmap.width;
        surface.height = bitmap.height;
        const context = surface.getContext('2d')!;
        context.drawImage(bitmap, 0, 0);
        const pixels = context.getImageData(60, 60, bitmap.width - 120, bitmap.height - 120).data;
        const counts = new Map<number, number>();
        let max = 0;
        for (let i = 0; i < pixels.length; i += 4) {
            const color = (pixels[i] << 16) | (pixels[i + 1] << 8) | pixels[i + 2];
            const count = (counts.get(color) ?? 0) + 1;
            counts.set(color, count);
            max = Math.max(max, count);
        }
        return 1 - max / (pixels.length / 4);
    }, image.toString('base64'));
}

for (const chapter of ['index', 'formats', 'db', 'plot', 'compute', 'map', 'urbane']) {
    test(chapter + '.html', async ({ page }) => {
        // Full-city Manhattan load and GPU sky-view rendering in urbane.html take ~3.5-4 min on macOS CI runners.
        test.setTimeout(chapter === 'urbane' ? 600_000 : 300_000);
        const preview = async (name: string) => {
            if (process.env.TUTORIAL_PREVIEW) {
                await page.screenshot({ path: join(tmpdir(), `autark-${chapter}.html-${name}.png`) });
            }
        };
        await page.route('https://overpass-api.de/**', route => route.abort());
        await page.goto('/' + chapter + '.html?overpass=offline');
        await expect(page.locator('.site-header')).toHaveCount(1);
        await expect(page.locator('.site-header a[href^="http"]')).toHaveCount(0);
        for (const logo of ['.logo-light', '.logo-dark']) {
            await expect.poll(() => page.locator(logo).first().evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
        }
        const toggle = page.locator('.theme-toggle');
        for (const dark of [true, false]) {
            await toggle.click();
            expect(await page.evaluate(() => document.documentElement.classList.contains('dark'))).toBe(dark);
            await expect(toggle).toHaveAttribute('aria-pressed', String(dark));
            const scheme = dark ? 'dark' : 'light';
            expect(await page.evaluate(() => localStorage.getItem('autark-tutorial:theme'))).toBe(scheme);
            await preview(scheme);
        }
        if (chapter === 'index') {
            await toggle.click();
            await page.reload();
            await expect(page.locator('html')).toHaveClass(/\bdark\b/);
            await toggle.click();
        }
        if (chapter !== 'urbane') {
            const nav = page.locator('nav.toc .series-nav');
            await expect(nav.locator('[aria-current="page"]')).toHaveText(await nav.locator(':scope > span').first().innerText());
            await expect(page.locator('main .series-nav')).toHaveCount(0);
        }
        const examples = page.locator('figure.example');
        if (!['index', 'urbane'].includes(chapter)) await expect(examples.first().locator('.run')).toBeAttached();
        for (const example of await examples.all()) {
            const title = (await example.getAttribute('data-title')) ?? 'Example';
            await test.step(title, async () => {
                await example.locator('.run').click();
                // This cell initializes DuckDB and imports five OSM layers before drawing.
                const timeout = chapter === 'map' && title === '3.1 · OSM base map' ? 180000 : 60000;
                const state = example.locator('.state');
                await expect(state).toHaveText(/^(done|error)/, { timeout });
                expect(await state.innerText()).toMatch(/^done/);
                const canvas = example.locator('.out canvas').first();
                if (chapter === 'map' && await canvas.count()) {
                    await expect.poll(() => visibleGeometry(canvas)).toBeGreaterThan(0.01);
                }
            });
        }
        if (chapter === 'formats') {
            const first = examples.first();
            const editor = first.locator('.cm-content');
            await editor.press('ControlOrMeta+a');
            await page.keyboard.insertText('return 42;');
            const saved = () => page.evaluate(() => localStorage.getItem('autark-tutorial:formats.html:3.1 · Read a GeoJSON file'));
            await expect.poll(async () => JSON.parse(await saved() ?? '{}').code).toBe('return 42;');
            await first.locator('.run').click();
            await expect(first.locator('.out')).toHaveText('42');
            await first.locator('.reset').click();
            await expect.poll(saved).toBeNull();
            await examples.nth(1).locator('.all').click();
            await expect(first.locator('.out')).toContainText('FeatureCollection');
        }
        if (chapter === 'urbane') {
            await page.waitForFunction(() => 'urbane' in window || document.querySelector('#loading-overlay.error'), undefined, { timeout: 480_000 });
            await expect(page.locator('#loading-overlay.error')).toHaveCount(0);
            expect(await page.evaluate(() => window.urbane.neighs.features.length)).toBeGreaterThan(0);
            const keyed = await page.evaluate(() => {
                const entries = JSON.parse(localStorage.getItem('urbane-sky-v2') ?? '[]');
                return entries.length > 0 && entries.every(([id, value]: [unknown, number]) => id != null && Number.isFinite(value));
            });
            expect(keyed).toBe(true);
            await page.locator('#weightsCompute').click();
            await expect(page.locator('#weightsCompute')).toBeEnabled({ timeout: 30000 });
            for (const level of ['active_buildings', 'neighborhoods']) {
                await page.evaluate(() => { window.urbane.state.selected = [window.urbane.neighs.features[0].autkId]; });
                await page.locator('#levelBtn').click();
                await expect(page.locator('#levelBtn')).toBeEnabled({ timeout: 60_000 });
                expect(await page.evaluate(() => window.urbane.state.level)).toBe(level);
                if (level === 'active_buildings') {
                    expect(await page.evaluate(async () => (await window.urbane.db.getLayer('active_buildings')).features.length)).toBeGreaterThan(0);
                }
            }
        }
        if (process.env.TUTORIAL_PREVIEW && await examples.count()) {
            await examples.first().evaluate(node => node.scrollIntoView({ block: 'start', behavior: 'instant' }));
            for (const scheme of ['light', 'dark']) {
                await preview('cell-' + scheme);
                await toggle.click();
            }
        }
        if (chapter !== 'urbane') {
            await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
            await page.setViewportSize({ width: 390, height: 844 });
            await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
            const outline = page.locator('.page-outline');
            await expect(outline).toHaveJSProperty('open', false);
            await outline.locator('summary').click();
            await expect(outline).toHaveJSProperty('open', true);
            await preview('mobile');
        }
    });
}
