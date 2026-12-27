import { writeFile } from 'node:fs/promises';
import { relative, sep } from 'node:path';
import type { Page, TestInfo } from '@playwright/test';
import type { IdentifiedCollection } from '@urban-toolkit/autk-core';
import type { AutkMap } from '@urban-toolkit/autk-map';
import type { FeatureCollection } from 'geojson';
import { expect, test } from '../test';

const file = '/data/milton-2024-10-10.geojson';

test('MAP03 keeps the bulletin and map in place while changing layers', async ({ page, request }) => {
    const source: FeatureCollection = await (await request.get(file)).json();
    const position = source.features.find(f => f.geometry.type === 'Point')!;
    const lines = source.features.filter(f => f.geometry.type === 'LineString');
    const junction = [-76.3, 29.5];
    expect(position.geometry).toMatchObject({ coordinates: junction });
    for (const forecast of [false, true]) {
        const endpoints = lines.flatMap(f => {
            if (f.properties?.forecast !== forecast || f.geometry.type !== 'LineString') return [];
            return [forecast ? f.geometry.coordinates[0] : f.geometry.coordinates.at(-1)];
        });
        expect(endpoints).toContainEqual(junction);
    }

    let imports = 0;
    page.on('request', req => { if (req.url().endsWith(file)) imports++; });
    await page.goto('/gallery/src/autk-map/map03.html');
    await expect(page.locator('[data-example-status]')).toHaveAttribute('data-state', 'ready', { timeout: 30000 });
    const counts = { total: 62, points: 1, lines: 28, recorded: 22, forecast: 6, polygons: 33, markers: 29 };
    for (const [id, count] of Object.entries(counts)) {
        await expect(page.locator('#' + id)).toHaveText(String(count));
    }
    const canvas = await page.locator('canvas').first().elementHandle();
    const size = await canvas!.boundingBox();
    const forecast = page.getByLabel('Forecast track and cone');
    const times = page.getByLabel('Time markers');
    await page.locator('details.example-source summary').click();
    const code = page.locator('details.example-source code');
    await expect(code).toContainText(file);
    const program = await code.innerText();
    await forecast.uncheck();
    await times.check();
    expect(await code.innerText()).toBe(program);
    await expect(page.locator('#map-status')).toHaveText('Recorded track only');
    await page.locator('aside summary').click();
    await forecast.check();
    await times.uncheck();
    expect(await code.innerText()).toBe(program);
    expect(await canvas!.evaluate(node => node.isConnected)).toBe(true);
    expect((await canvas!.boundingBox())?.height).toEqual(size?.height);
    expect(imports).toBe(1);
    await page.setViewportSize({ width: 390, height: 844 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});

async function openProgram(page: Page, info: TestInfo, program: string) {
    const host = info.outputPath('index.html');
    await writeFile(host, '<style>body{margin:0}canvas{display:block;width:100vw;height:100vh}</style><canvas></canvas>');
    await writeFile(info.outputPath('example.ts'), program);
    await page.goto('/' + relative(process.cwd(), host).split(sep).join('/'));
}

test('MAP03 copied program renders the three geometry types on a bare canvas', async ({ page }, info) => {
    await page.goto('/gallery/src/autk-map/map03.html');
    await page.locator('details.example-source summary').click();
    const code = page.locator('details.example-source code');
    await expect(code).toContainText(file);
    const program = await code.innerText();
    expect(program).not.toMatch(/showLayers|setTooltip|autk-db|western-atlantic-land/);
    await openProgram(page, info, program + '\nexport { map, storm };');
    const layers = await page.evaluate(async () => {
        const url = new URL('example.ts', location.href).href;
        const { map, storm }: { map: AutkMap; storm: IdentifiedCollection<FeatureCollection> } = await import(url);
        const types = new Map(storm.features.map(f => [f.autkId, f.geometry.type]));
        return map.getLayerOrder().map(id => ({
            id, geometries: map.getFeatureIds(id).map(key => types.get(key)),
        }));
    });
    expect(layers).toEqual([
        { id: 'areas', geometries: Array(33).fill('Polygon') },
        { id: 'track', geometries: Array(28).fill('LineString') },
        { id: 'position', geometries: ['Point'] },
    ]);
});

test('MAP03 gallery renderer picks original track and time labels with reordered features', async ({ page, request }, info) => {
    const source: FeatureCollection = await (await request.get(file)).json();
    source.features.reverse();
    await page.route('**' + file, route => route.fulfill({ json: source }));
    await openProgram(page, info, `
        import { AutkMap } from '@urban-toolkit/autk-map';
        import { renderMilton } from '/gallery/src/autk-map/milton.ts';
        export const map = new AutkMap(document.querySelector('canvas')!, { showUi: false });
        await map.init();
        export const { showLayers } = await renderMilton(map, '/data/');
        showLayers(true, false);
        map.draw();
    `);
    const app = await page.evaluateHandle(async () => {
        const url = new URL('example.ts', location.href).href;
        const { map, showLayers }: { map: AutkMap; showLayers: (forecast: boolean, times: boolean) => void } = await import(url);
        return { map, showLayers };
    });

    async function hover(lon: number, lat: number) {
        const xy = await app.evaluate(({ map }, [x, y]) => map.lonLatToScreen(x, y)!, [lon, lat]);
        await page.mouse.move(...xy);
    }
    const tooltip = page.getByRole('tooltip');
    await hover(-81.25, 28.05);
    await expect(tooltip).toHaveText('Recorded · Hurricane');
    await hover(-74.55, 29.55);
    await expect(tooltip).toHaveText('Forecast · Tropical storm');
    await page.mouse.move(0, 0);
    await app.evaluate(({ showLayers }) => showLayers(true, true));
    await hover(-72.8, 29.6);
    await expect(tooltip).toHaveText('11/10 06:00 UTC');

    await page.mouse.wheel(0, -150);
    const view = () => app.evaluate(({ map }) => map.lonLatToScreen(-72.8, 29.6));
    await page.mouse.move(0, 0);
    await expect(tooltip).toHaveCount(0);
    const zoomed = await view();
    await app.evaluate(({ showLayers }) => showLayers(false, true));
    expect(await view()).toEqual(zoomed);
    await hover(-80.5, 28.5);
    await expect(tooltip).toHaveText('10/10 09:00 UTC');
    await hover(-72.8, 29.6);
    await expect(tooltip).toHaveCount(0);
    await app.evaluate(({ showLayers }) => showLayers(false, false));
    await hover(-81.25, 28.05);
    await expect(tooltip).toHaveText('Recorded · Hurricane');
    await hover(-74.55, 29.55);
    await expect(tooltip).toHaveCount(0);
});
