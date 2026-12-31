import type { Page } from '@playwright/test';
import { expect, test } from '../test';
import { examples } from '../../../catalog';

async function open(page: Page, n: number, suffix = '') {
    const id = 'UI' + String(n).padStart(2, '0');
    const lesson = examples.find(item => item.id === id)!;
    await page.goto('/gallery/' + lesson.path + suffix);
    await expect(page.locator('[data-example-status]')).toHaveAttribute('data-state', 'ready', { timeout: 45000 });
    await expect(page.locator('.example-learning li a').first()).toHaveText(new RegExp('^' + lesson.baseId + ' · '));
    await expect(page.locator('.example-learning li a')).toHaveCount(examples.filter(item => item.baseId === lesson.baseId).length);
}

async function brush(page: Page) {
    const overlay = page.locator('.autkBrush .overlay').first();
    await overlay.scrollIntoViewIfNeeded();
    const box = (await overlay.boundingBox())!;
    await page.mouse.move(box.x + box.width * 0.05, box.y + box.height * 0.1);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * 0.52, box.y + box.height * 0.94, { steps: 6 });
    await page.mouse.up();
    await expect(page.locator('.autkBrush .selection').first()).toBeVisible();
}

async function narrow(page: Page) {
    for (const width of [760, 390, 320, 1200]) {
        await page.setViewportSize({ width, height: 900 });
        await expect.poll(() => page.evaluate(() => {
            const canvas = document.querySelector('canvas')!;
            const charts = [...document.querySelectorAll('#plotScatter > svg, #plotHistogram > svg')];
            return document.documentElement.scrollWidth <= innerWidth && canvas.clientWidth >= 200 &&
                canvas.clientHeight >= 180 && charts.every(chart => {
                    const box = chart.getBoundingClientRect();
                    return !box.width || (box.width > 190 && box.right <= innerWidth && box.height >= 200);
                });
        }), { message: 'Usable panels at ' + width }).toBe(true);
    }
}

for (const n of [3, 4]) {
    test('UI' + String(n).padStart(2, '0') + ' keeps the same brush and chart containers through layout changes', async ({ page }) => {
        await open(page, n);
        await brush(page);
        const selected = await page.locator('#reading').innerText();
        expect(selected).toContain('km²');
        const original = await page.locator('#plotScatter').elementHandle();
        if (n === 3) {
            await page.getByRole('tab').first().press('ArrowRight');
            await expect(page.locator('#plotHistogram rect.autkMark').first()).toBeVisible();
            await page.getByRole('tab').last().press('ArrowLeft');
            const move = page.getByLabel('Move Charts');
            await expect(move).toHaveValue('bottom');
            await expect(page.locator('[data-workspace-region="bottom"] #plotScatter')).toBeVisible();
            const height = page.getByRole('separator', { name: 'Resize Chart height' });
            await expect(height).toHaveAttribute('aria-orientation', 'horizontal');
            await height.press('ArrowUp');
            await expect(height).toHaveAttribute('aria-valuenow', '386');
            await move.selectOption('right');
            await expect(page.locator('[data-workspace-region="right"] #plotScatter')).toBeVisible();
            const width = page.getByRole('separator', { name: 'Resize Chart width' });
            await expect(width).toHaveAttribute('aria-orientation', 'vertical');
            await width.press('ArrowLeft');
            await expect(width).toHaveAttribute('aria-valuenow', '456');
            await move.selectOption('bottom');
            await expect(height).toHaveAttribute('aria-valuenow', '386');
            await move.selectOption('right');
            await expect(width).toHaveAttribute('aria-valuenow', '456');
            await page.getByText('Restore layout').click();
            await expect(height).toHaveAttribute('aria-valuenow', '370');
            await expect(move).toHaveValue('bottom');
        } else {
            for (const chart of ['#plotHistogram', '#plotScatter']) {
                await expect(page.locator('[data-slot=charts] .autk-panel').filter({ has: page.locator(chart) })).toHaveCSS('background-color', 'rgb(255, 255, 255)');
            }
            const handle = page.getByRole('separator', { name: 'Chart width' });
            const charts = page.locator('#grid-host [data-slot=charts]');
            await expect(handle).toHaveAttribute('aria-controls', await charts.getAttribute('id') as string);
            await expect(handle).toHaveAttribute('aria-orientation', 'vertical');
            await expect.poll(() => handle.evaluate(el => {
                const grip = getComputedStyle(el, '::before');
                const rail = el.getBoundingClientRect();
                const map = document.querySelector('#grid-host canvas')!.getBoundingClientRect();
                const plots = document.querySelector('#grid-host [data-slot=charts]')!.getBoundingClientRect();
                return grip.width === '4px' && grip.height === '40px' &&
                    Math.abs((rail.left + rail.right) - (map.right + plots.left)) < 3 &&
                    Math.abs(rail.top - plots.top) < 1 && Math.abs(rail.bottom - plots.bottom) < 1;
            })).toBe(true);
            await handle.scrollIntoViewIfNeeded();
            const rail = (await handle.boundingBox())!;
            const x = rail.x + rail.width / 2;
            const y = rail.y + rail.height * 0.8;
            const originalWidth = (await charts.boundingBox())!.width;
            await page.mouse.move(x, y);
            await page.mouse.down();
            await page.mouse.move(x - 32, y, { steps: 4 });
            await page.mouse.up();
            await expect.poll(async () => (await charts.boundingBox())!.width).toBeCloseTo(originalWidth + 32, 0);
            const before = Number(await handle.getAttribute('aria-valuenow'));
            await handle.press('ArrowLeft');
            await expect(handle).toHaveAttribute('aria-valuenow', String(before + 16));
            const about = page.getByText('About these measurements');
            await about.click();
            await expect(page.getByRole('dialog', { name: 'Measurements' })).toContainText('State Plane');
            await page.keyboard.press('Escape');
            await expect(page.getByRole('dialog', { name: 'Measurements' })).toBeHidden();
            await about.focus();
        }
        if (n === 4) {
            await page.setViewportSize({ width: 390, height: 900 });
            await expect(page.getByRole('separator', { name: 'Chart width' })).toBeHidden();
        }
        await narrow(page);
        if (n === 4) await expect(page.getByText('About these measurements')).toBeFocused();
        expect(await original!.evaluate(node => node.isConnected)).toBe(true);
        await expect(page.locator('#reading')).toHaveText(selected);
        await expect(page.locator('.autkBrush .selection').first()).toBeVisible();
        if (n === 4) {
            await page.reload();
            await expect(page.getByRole('separator', { name: 'Chart width' })).toHaveAttribute('aria-valuenow', '488');
        }
    });
}

test.describe('UI04 on a high-density display', () => {
    test.use({ deviceScaleFactor: 2 });

    test('UI04 keeps the map level with the chart stack when widening either column', async ({ page }) => {
        await page.setViewportSize({ width: 1050, height: 900 });
        await open(page, 4);
        const handle = page.getByRole('separator', { name: 'Chart width' });
        const map = page.locator('#grid-host canvas');
        const histogram = page.locator('[data-slot=charts] .autk-panel').filter({ has: page.locator('#plotHistogram') });
        const initial = (await map.boundingBox())!;
        for (const key of ['End', 'Home', 'End', 'Home']) {
            await handle.press(key);
            const width = () => map.evaluate(canvas => canvas.clientWidth);
            if (key === 'End') await expect.poll(width).toBeLessThan(initial.width);
            else await expect.poll(width).toBeGreaterThan(initial.width);

            const box = (await map.boundingBox())!;
            const chart = (await histogram.boundingBox())!;
            expect(box.height).toBe(initial.height);
            expect(Math.abs((box.y + box.height) - (chart.y + chart.height))).toBeLessThanOrEqual(1);
        }
    });
});

test('UI03 fills both layouts with either chart without internal scrolling', async ({ page }) => {
    await open(page, 3);
    for (const [width, position] of [[1200, 'right'], [1200, 'bottom'], [820, 'right'], [760, 'bottom'], [390, 'mobile'], [320, 'mobile']] as const) {
        await page.setViewportSize({ width, height: 900 });
        if (position !== 'mobile') await page.getByLabel('Move Charts').selectOption(position);
        if (position === 'right') await page.getByRole('separator', { name: 'Chart width' }).press(width === 1200 ? 'End' : 'Home');
        if (width === 1200 && position === 'bottom') await page.getByRole('separator', { name: 'Chart height' }).press('End');
        for (const tab of await page.getByRole('tab').all()) {
            await tab.click();
            await expect.poll(() => page.locator('#grid-host .autk-cell-grid:visible').evaluate(container => {
                const svg = container.querySelector('[role="tabpanel"]:not([hidden]) svg');
                if (!svg) return false;
                const box = svg.getBoundingClientRect();
                for (let el = svg.parentElement; el && el.id !== 'app'; el = el.parentElement) {
                    if (!/auto|scroll|hidden/.test(getComputedStyle(el).overflowY)) continue;
                    const panel = el.getBoundingClientRect();
                    if (el.scrollHeight > el.clientHeight + 1 || box.bottom > panel.bottom + 1 || box.top < panel.top - 1) return false;
                }
                const grid = container.getBoundingClientRect();
                const title = svg.querySelector('.x.axis .axis-label')?.getBoundingClientRect();
                if (title && (title.bottom > grid.bottom + 1 || grid.bottom - title.bottom > 16)) return false;
                return box.height >= 200 && Math.abs(grid.width - box.width) < 2 && Math.abs(grid.bottom - box.bottom) < 2;
            }), { message: 'Chart fills ' + position + ' at ' + width }).toBe(true);
        }
    }
});

test('UI02 clears the shared selection without erasing the originating brush early', async ({ page }) => {
    await open(page, 2);
    await expect(page.getByText('Hide neighborhoods', { exact: true })).toHaveCount(0);
    await expect.poll(() => page.evaluate(() => {
        const gap = document.querySelector('#neighborhood-details')!.getBoundingClientRect().top -
            document.querySelector('#plotBody svg')!.getBoundingClientRect().bottom;
        const bars = [...document.querySelectorAll('#study .autk-panel-header, #study .autk-panel-footer')];
        const boxes = bars.map(bar => bar.getBoundingClientRect());
        return gap >= 0 && gap <= 8 && boxes.length === 4 &&
            boxes.every(box => box.height === boxes[0].height) &&
            boxes[0].top === boxes[2].top && boxes[1].bottom === boxes[3].bottom;
    })).toBe(true);
    await brush(page);
    const clear = page.getByRole('button', { name: 'Clear selection' });
    await expect(page.locator('#plot .autk-panel-header button')).toHaveCount(1);
    await expect(page.locator('#tools output, #neighborhood-name')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Reset view' })).toHaveCount(0);
    await expect(clear).toBeEnabled();
    await expect(page.locator('.autkBrush .selection')).toBeVisible();
    await clear.click();
    await expect(page.locator('.autkBrush .selection')).toBeHidden();
    await expect(clear).toBeDisabled();
    await expect(page).not.toHaveURL(/brushed=|box=/);
});

test('UI02 reopens a brush at a new width and still resolves legacy links', async ({ page }) => {
    await page.goto('/gallery/src/autk-ui/ui08.html#brushed=0,3&hideLayer=1');
    await expect(page).toHaveURL(/ui02.html#/);
    const clear = page.getByRole('button', { name: 'Clear selection' });
    await expect(clear).toBeEnabled();
    const marks = page.locator('#plotBody circle.autkMark');
    const fills = () => marks.evaluateAll(nodes => nodes.map(node => getComputedStyle(node).fill));
    const initial = await fills();
    await clear.click();
    await expect(clear).toBeDisabled();
    const cleared = await fills();
    expect(initial.filter((color, i) => color !== cleared[i])).toHaveLength(2);
    await brush(page);
    await expect(page).toHaveURL(/brushed=MN/);
    await page.mouse.move(0, 0);
    const selection = await fills();
    expect(selection).not.toEqual(cleared);
    await page.setViewportSize({ width: 390, height: 900 });
    await page.reload();
    await expect(clear).toBeEnabled();
    await expect.poll(fills).toEqual(selection);
    await expect(page.locator('.autkBrush .selection')).toBeVisible();
    await narrow(page);
});

test('UI07 keeps a single district summary and allows comparison by keyboard', async ({ page }) => {
    await open(page, 7);
    const summary = page.locator('#comparison .autk-kpi-grid');
    await expect(summary).toContainText('MN06');
    await expect(summary).toContainText('0.70 km²');
    const compare = page.getByRole('button', { name: 'Compare districts' });
    await compare.press('Enter');
    const mn06 = page.locator('tr').filter({ hasText: 'MN06' });
    await expect(mn06.locator('td')).toHaveText(['MN06', '5', '0.70 km²']);
    await expect(page.locator('tr').filter({ hasText: 'MN64' })).toContainText('3.56 km²');
    await page.keyboard.press('Escape');
    await expect(compare).toBeFocused();
    await compare.click();
    await page.getByRole('button', { name: 'MN64', exact: true }).press('Enter');
    await expect(summary).toContainText('MN64');
    await expect(summary).toContainText('3.56 km²');
    await expect(compare).toBeFocused();
    await page.locator('rect.autkMark').filter({ hasText: 'MN06' }).click();
    await expect(summary).toContainText('MN06');
    await expect(summary).toContainText('0.70 km²');
    await page.setViewportSize({ width: 320, height: 900 });
    await compare.click();
    await expect(mn06).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('UI08 changes airport routes by keyboard and returns focus on Escape', async ({ page }) => {
    await open(page, 8);
    const trigger = page.getByRole('button', { name: 'Destination', exact: true });
    await expect(page.locator('#tools [aria-haspopup="menu"]')).toHaveCount(1);
    const bar = page.locator('.map-stage .autk-slot-top-left .autk-bar');
    await expect(bar).toBeVisible();
    await expect(bar.getByRole('button')).toHaveCount(1);
    await expect.poll(() => bar.evaluate(el => el.offsetHeight <= 48 && el.offsetWidth <= 230)).toBe(true);
    await trigger.press('ArrowDown');
    const menu = page.locator('.map-stage .autk-popover');
    await expect(menu.locator('[aria-current=true]')).toContainText('Midtown Center');
    for (const width of [1200, 320, 1200]) {
        await page.setViewportSize({ width, height: 900 });
        await expect.poll(() => menu.evaluate(el => {
            const map = el.closest('.map-stage')!.getBoundingClientRect();
            const box = el.getBoundingClientRect();
            return box.left >= map.left && box.right <= map.right && box.bottom <= map.bottom && box.top > map.top;
        })).toBe(true);
    }
    await page.keyboard.press('End');
    await page.keyboard.press('Escape');
    await expect(trigger).toBeFocused();
    await expect(page.locator('#taxi-route-status')).toHaveText('5,684 trips');
    await trigger.click();
    const zone = page.getByRole('menuitem', { name: /Midtown East/ });
    await expect(zone).toHaveAttribute('title', /trips$/);
    await zone.focus();
    await page.keyboard.press('Enter');
    await expect(page.locator('#taxi-destination')).toHaveText('Midtown East');
    await page.getByLabel('Previous drop-off zone').click();
    await trigger.click();
    await expect(menu.locator('[aria-current=true]')).toContainText('Midtown Center');
    await page.keyboard.press('Escape');
    await expect(page.locator('#taxi-hours-status')).toHaveText('All hours · 2,426 JFK · 3,258 LaGuardia');
});

for (const n of [1, 5]) {
    test('UI0' + n + ' overlays the toolbar and legend in separate map slots', async ({ page }) => {
        await open(page, n);
        const tools = page.locator('.map-stage .autk-slot-top-center > .autk-bar');
        await expect(tools).toBeVisible();
        if (n === 5) await expect(tools.locator('select, #sample-center, .autk-segmented')).toHaveCount(0);
        for (const width of [1200, 320]) {
            await page.setViewportSize({ width, height: 900 });
            await expect.poll(() => tools.evaluate(el => {
                const map = document.querySelector('.map-stage')!.getBoundingClientRect();
                const key = document.querySelector('#legend')!.getBoundingClientRect();
                const bar = el.getBoundingClientRect();
                const canvas = document.querySelector('canvas')!.getBoundingClientRect();
                return bar.top > canvas.top && bar.bottom < key.top && bar.left >= canvas.left &&
                    bar.right <= canvas.right && el.scrollWidth <= el.clientWidth + 1 &&
                    Math.abs(bar.left + bar.right - map.left - map.right) <= 2 &&
                    key.left >= map.left && Math.abs(map.right - key.right - 10) <= 2 && Math.abs(map.bottom - key.bottom - 38) <= 2;
            })).toBe(true);
        }
    });
}

test('UI01 shares opacity and reads pixels directly from the map', async ({ page }) => {
    await open(page, 1);
    const tools = page.getByRole('group', { name: 'Satellite image controls' });
    await expect(tools.getByRole('combobox')).toHaveClass(/autk-select/);
    await expect(tools.locator('.autk-segmented')).toBeVisible();
    await expect(tools.getByText('Bookmark')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Read map center' })).toHaveCount(0);
    const medium = await tools.evaluate(el => getComputedStyle(el).getPropertyValue('--autk-control-md').trim());
    await expect(tools.getByRole('combobox')).toHaveCSS('min-height', medium);
    await expect(tools.getByRole('combobox')).toHaveCSS('background-image', 'none');
    const slider = tools.locator('.autk-range').getByRole('slider', { name: 'Image opacity' });
    await slider.press('Home');
    await expect(page).toHaveURL(/opacity=0/);
    await expect(page).not.toHaveURL(/(?:title|saved)=/);
    await page.reload();
    await expect(slider).toHaveValue('0');
    await expect(tools.locator('.autk-range-value')).toHaveText('0%');
    const sample = page.locator('#sample-values');
    await expect(sample).toHaveText('40.78120° N · 73.96650° W · 376 DN');
    const canvas = page.locator('.map-stage canvas');
    const bounds = (await canvas.boundingBox())!;
    await canvas.click({ position: { x: bounds.width * 0.55, y: bounds.height * 0.5 } });
    await expect(sample).toHaveText(/^40\.\d{5}° N · 73\.\d{5}° W · \d+ DN$/);
    await expect(sample).not.toContainText('73.96650° W');
    const location = (await sample.innerText()).split(' · ').slice(0, 2).join(' · ');
    const before = await sample.innerText();
    await tools.getByRole('combobox').selectOption('3');
    await expect(sample).toContainText(location);
    await expect(sample).not.toHaveText(before);
    await page.locator('details.example-source summary').click();
    const program = page.locator('details.example-source code');
    await expect(program).toContainText('ui.toolbar(');
    await expect(program).not.toContainText('Bookmark');
    await expect(program).not.toContainText('Read map center');
});

test('UI01 keeps the map toolbar steady across band and opacity changes', async ({ page }) => {
    await open(page, 1);
    const bar = page.getByRole('group', { name: 'Satellite image controls' });
    const band = bar.getByRole('combobox');
    const opacity = bar.getByRole('slider');
    await page.evaluate(() => document.fonts.ready);
    const viridis = bar.getByRole('button', { name: 'Viridis' });
    const magma = bar.getByRole('button', { name: 'Magma' });
    const bounds = () => Promise.all([bar, band, viridis, magma, opacity].map(control => control.boundingBox()));
    for (const width of [1200, 320]) {
        await page.setViewportSize({ width, height: 900 });
        await band.selectOption('2');
        await opacity.press('Home');
        const before = await bounds();
        for (const key of ['0', '1', '3']) {
            await band.selectOption(key);
            await expect.poll(bounds).toEqual(before);
        }
        await magma.click();
        await expect.poll(bounds).toEqual(before);
        await viridis.click();
        await expect.poll(bounds).toEqual(before);
        await opacity.press('End');
        await expect(bar.locator('.autk-range-value')).toHaveText('100%');
        await expect.poll(bounds).toEqual(before);
    }
});

test('UI01 restores the chosen band and palette without a history step for each camera move', async ({ page }) => {
    await open(page, 1);
    await page.getByLabel('Band', { exact: true }).selectOption('3');
    await page.getByText('Magma', { exact: true }).click();
    await expect(page).toHaveURL(/palette=magma/);
    await expect(page.locator('#sample-values')).toHaveText('40.78120° N · 73.96650° W · 5440 DN');
    await page.reload();
    await expect(page.locator('#sample-values')).toHaveText('40.78120° N · 73.96650° W · 5440 DN');
    await page.goBack();
    await expect(page.getByText('Viridis', { exact: true })).toHaveAttribute('aria-pressed', 'true');
});

test('UI05 switches bands directly in the panel and opens the full sample from the toolbar', async ({ page }) => {
    await open(page, 5);
    const tools = page.getByRole('group', { name: 'Satellite image controls' });
    const trigger = tools.getByRole('button', { name: 'Map band' });
    const compare = tools.getByRole('button', { name: 'All bands' });
    const reading = page.locator('#sample-values');
    const panel = page.getByRole('region', { name: 'Map band' });
    await expect(tools.getByRole('button')).toHaveCount(2);
    await expect(reading).toHaveText('Near infrared · 5440 DN');
    await trigger.click();
    const red = panel.getByRole('button', { name: 'Red B04' });
    await red.click();
    await expect(red).toHaveAttribute('aria-pressed', 'true');
    await expect(reading).toHaveText('Red · 376 DN');
    await expect(panel).toBeVisible();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await compare.click();
    await expect(panel).toBeHidden();
    const dialog = page.getByRole('dialog', { name: 'All bands' });
    await expect(dialog.getByRole('row', { name: 'Red 376' })).toBeVisible();
    await expect(dialog.getByRole('row', { name: 'Near infrared 5440' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(compare).toBeFocused();
    await trigger.click();
    await expect(red).toHaveAttribute('aria-pressed', 'true');
    await panel.getByRole('button', { name: 'Near infrared B08' }).click();
    await expect(reading).toHaveText('Near infrared · 5440 DN');
    await page.keyboard.press('Escape');
    await expect(trigger).toBeFocused();
});

test('UI05 opens either overlay independently on a narrow map', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 780 });
    await open(page, 5);
    await page.getByRole('button', { name: 'All bands' }).click();
    const dialog = page.getByRole('dialog', { name: 'All bands' });
    await expect(dialog).toBeInViewport({ ratio: 1 });
    await dialog.getByRole('button', { name: 'Close All bands' }).click();
    await page.getByRole('button', { name: 'Map band' }).click();
    const panel = page.getByRole('region', { name: 'Map band' });
    const map = (await page.locator('.map-stage').boundingBox())!;
    const bounds = (await panel.boundingBox())!;
    expect(bounds.y).toBeGreaterThan(map.y);
    expect(bounds.y + bounds.height).toBeLessThanOrEqual(map.y + map.height);
    await expect(panel.getByRole('button', { name: 'Near infrared B08' })).toBeInViewport({ ratio: 1 });
    await panel.getByRole('button', { name: 'Close' }).click();
    await expect(panel).toBeHidden();
});

test('UI09 retries neighborhood polygons and distinguishes empty responses from failure', async ({ page }) => {
    let requests = 0;
    await page.route('**/mnt_neighs_proj.geojson', route => {
        requests++;
        if (requests === 1) return route.fulfill({ status: 503 });
        if (requests === 3) return route.fulfill({ json: { type: 'FeatureCollection', features: [] } });
        return route.continue();
    });
    await open(page, 9);
    const retry = page.getByRole('button', { name: 'Retry' });
    await expect(retry).toBeFocused();
    await expect(page.locator('.autk-error-toast')).toContainText('HTTP 503');
    await retry.press('Enter');
    await expect(page.locator('#tools')).toContainText('38 features');
    await expect(page.locator('#tools button:visible')).toHaveCount(2);
    await page.getByRole('button', { name: 'Simulate slow connection' }).click();
    await expect(page.getByText('No features in this layer')).toBeVisible();
    await expect(page.locator('.autk-error-toast')).toBeHidden();
    await retry.click();
    await expect(page.locator('#tools')).toContainText('38 features');
    expect(requests).toBe(4);
});

test('UI09 demonstrates failure and retry even with locally cached data', async ({ page }) => {
    await open(page, 9);
    await expect(page.locator('#map-status')).toBeHidden();
    await expect(page.locator('#map-status')).toBeEmpty();
    await page.getByRole('button', { name: 'Simulate failed request' }).click();
    await expect(page.locator('.autk-loading-spinner')).toBeVisible();
    await expect(page.locator('.autk-error-toast')).toContainText('Simulated request failure');
    await page.getByRole('button', { name: 'Retry' }).click();
    await expect(page.locator('#tools')).toContainText(/\d+ features/);
    await expect(page.locator('.autk-loading-spinner')).toBeHidden();
    await expect(page.locator('.autk-error-toast')).toBeHidden();
    await page.getByRole('button', { name: 'Simulate slow connection' }).click();
    await expect(page.locator('.autk-loading-spinner')).toBeVisible();
    await expect(page.locator('#tools')).toContainText(/\d+ features/);
    await expect(page.locator('.autk-loading-spinner')).toBeHidden();
});

test('UI10 keeps the selected layer in its compact toolbar', async ({ page }) => {
    await open(page, 10);
    const width = page.getByRole('slider', { name: 'Toolbar width' });
    const panel = page.locator('.map-stage .autk-slot-top-right .autk-panel');
    const sizing = page.locator('.map-stage .autk-slot-bottom-right .autk-panel');
    await expect(sizing.getByRole('slider')).toBeVisible();
    await expect(width).toHaveValue('230');
    await expect(page.getByRole('combobox', { name: 'Layer' })).toHaveValue('Districts');
    await expect(page.getByRole('button', { name: 'More options' })).toBeVisible();
    const fill = page.getByLabel('District color');
    await fill.fill('#d99326');
    const visible = page.getByRole('switch', { name: 'Visible' });
    await visible.click();
    await expect(fill).toBeDisabled();
    await expect(page.getByRole('slider', { name: 'District opacity' })).toBeDisabled();
    await visible.click();
    await expect(fill).toHaveValue('#d99326');
    await page.getByRole('combobox', { name: 'Layer' }).selectOption({ label: 'Buildings' });
    await expect(fill).toBeHidden();
    await page.getByRole('slider', { name: 'Building opacity' }).press('End');
    const fillsWidth = () => panel.evaluate(el => {
        const slider = document.querySelector<HTMLInputElement>('#toolbar-width')!;
        const stage = el.closest('.map-stage')!.getBoundingClientRect();
        const control = slider.closest('.autk-panel')!;
        const box = control.getBoundingClientRect();
        return box.left > stage.left && box.right < stage.right && box.bottom < stage.bottom &&
            box.top > el.getBoundingClientRect().bottom && control.querySelector('output')!.textContent === slider.value + ' px' &&
            Number(slider.max) === Math.round(stage.width) - 72 && el.offsetWidth === Number(slider.value) && el.scrollWidth <= el.clientWidth + 1;
    });
    await expect.poll(fillsWidth).toBe(true);
    await expect(page.getByRole('combobox', { name: 'Layer' })).toBeVisible();
    await page.getByRole('button', { name: 'More options' }).click();
    const actions = page.getByRole('dialog', { name: 'More options' }).getByRole('button');
    await expect(actions).toHaveCount(2);
    await expect(actions.first()).toHaveClass(/autk-btn/);
    await expect(actions.last()).toHaveCSS('font-size', await actions.first().evaluate(el => getComputedStyle(el).fontSize));
    await expect(page.getByRole('combobox', { name: 'Layer' })).toHaveClass(/autk-select/);
    await page.keyboard.press('Escape');
    await width.press('End');
    await expect.poll(fillsWidth).toBe(true);
    await expect(page.getByRole('combobox', { name: 'Layer' })).toBeHidden();
    await expect(page.getByRole('button', { name: 'Buildings', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await width.press('Home');
    await expect(page.getByRole('combobox', { name: 'Layer' })).toHaveValue('Buildings');
    await width.press('End');
    await page.setViewportSize({ width: 320, height: 900 });
    await expect(page.getByRole('combobox', { name: 'Layer' })).toBeVisible();
    await page.getByRole('slider', { name: 'Building opacity' }).press('Home');
    await expect.poll(fillsWidth).toBe(true);
    await page.getByRole('slider', { name: 'Building opacity' }).press('End');
    await expect(page.getByRole('button', { name: 'More options' })).toBeVisible();
    await page.setViewportSize({ width: 1200, height: 900 });
    await expect.poll(fillsWidth).toBe(true);
    await expect(page.getByRole('slider', { name: 'Building opacity' })).toHaveValue('100');
    await page.getByRole('button', { name: 'Districts', exact: true }).click();
    await expect(fill).toHaveValue('#d99326');
});

test('UI11 reopens a Berlin coloring saved under the previous UI13 number', async ({ page }) => {
    await page.goto('/gallery/src/autk-ui/ui13.html?variant=diverging#berlin');
    await expect(page).toHaveURL(/ui11\.html\?variant=diverging#berlin$/);
    await expect(page.getByLabel('Coloring', { exact: true })).toHaveValue('diverging');
});

test('UI11 switches legends on the same Berlin map for every coloring', async ({ page }) => {
    await open(page, 11);
    await expect(page.locator('#map-status')).toBeHidden();
    await expect(page.locator('#map-status')).toBeEmpty();
    const coloring = page.getByLabel('Coloring', { exact: true });
    await expect(coloring).toHaveClass(/autk-select/);
    for (const value of ['category-short', 'sequential', 'diverging', 'category']) {
        await coloring.selectOption(value);
        if (value !== 'category') await expect(page).toHaveURL(new RegExp('variant=' + value));
        const native = page.locator('#workspace [role=tabpanel]');
        await expect(native).toBeVisible();
        await page.getByRole('tab', { name: 'autk-ui' }).click();
        await expect(native).toBeHidden();
        const legend = page.locator('.autk-color-key');
        await expect(legend).toHaveCount(1);
        if (value.startsWith('category')) {
            await expect(legend.locator('i')).toHaveCount(value === 'category' ? 12 : 8);
        } else {
            await expect(legend.locator('.autk-color-ramp')).toBeVisible();
        }
        await expect(legend).toBeVisible();
        await page.getByRole('tab', { name: 'autk-map' }).click();
        await expect(legend).toBeHidden();
        await expect(native).toContainText(await legend.locator('strong').textContent() ?? '');
        await expect(coloring).toHaveValue(value);
    }
    await page.getByRole('tab', { name: 'autk-ui' }).click();
    await narrow(page);
});

test('UI12 changes the selected building and shows only the report and Reset', async ({ page }) => {
    await open(page, 12);
    const proposal = page.locator('#proposal');
    const footer = page.locator('#study aside .autk-panel-footer');
    await expect(footer).toHaveText('Changes are temporary.');
    const aligned = () => footer.evaluate(element => {
        const map = document.querySelector('#map-help')!.getBoundingClientRect();
        const panel = element.getBoundingClientRect();
        return panel.y === map.y && panel.height === map.height;
    });
    await expect.poll(aligned).toBe(true);
    await expect(proposal).toContainText('27.2 m');
    await expect(proposal).toContainText('Lower Manhattan Hospital');
    await expect(proposal.getByText('Review notes')).toHaveCount(0);
    const canvas = page.locator('.map-stage canvas').first();
    const input = proposal.getByRole('spinbutton');
    const apply = proposal.getByRole('button', { name: 'Apply' });
    await input.fill('');
    await apply.click();
    await expect(input).toBeVisible();
    await input.fill('-1');
    await apply.click();
    await expect(input).toBeVisible();
    await input.fill('65');
    await apply.hover();
    const original = await canvas.screenshot();
    await apply.click();
    await expect(proposal.getByText('+37.8 m')).toBeVisible();
    await expect.poll(aligned).toBe(true);
    await expect(proposal.getByRole('button')).toHaveText(['Reset']);
    await expect(input).toBeHidden();
    await expect.poll(async () => original.equals(await canvas.screenshot())).toBe(false);
    await proposal.getByRole('button', { name: 'Reset' }).click();
    await expect(input).toBeVisible();
    await expect(proposal).not.toContainText('+37.8 m');
    await expect.poll(async () => original.equals(await canvas.screenshot())).toBe(true);
});

test('UI06 separates the compact filter panel from the linked views', async ({ page }) => {
    await open(page, 6);
    const tools = page.locator('#tools .autk-panel');
    const clear = page.getByRole('button', { name: 'Clear areas' });
    await expect(page.locator('#study .autk-panel-header').first()).toContainText('Clear areas');
    await expect(clear).toBeVisible();
    await page.getByRole('button', { name: 'Pickups', exact: true }).focus();
    for (const width of [1200, 820, 390, 320, 1200]) {
        await page.setViewportSize({ width, height: 900 });
        const endpoint = width >= 900 ? page.getByRole('button', { name: 'Pickups', exact: true })
            : page.getByRole('combobox', { name: 'Trip end' });
        await expect(endpoint).toBeFocused();
        await expect.poll(() => tools.evaluate(panel => {
            const bounds = panel.getBoundingClientRect();
            const views = document.getElementById('study')!.getBoundingClientRect();
            const gap = getComputedStyle(document.querySelector('#study .autk-split')!).columnGap;
            const controls = [...panel.querySelectorAll('button, select')].map(el => el.getBoundingClientRect())
                .filter(rect => rect.width > 0);
            const centers = controls.map(rect => rect.top + rect.height / 2);
            return Math.abs(views.top - bounds.bottom - parseFloat(gap)) < 1 && views.top > bounds.bottom &&
                controls.every(rect => rect.left >= bounds.left && rect.right <= bounds.right) &&
                (innerWidth < 800 || Math.max(...centers) - Math.min(...centers) < 1);
        })).toBe(true);
    }
});

test('UI06 applies a shared endpoint and pickup interval to Midtown trips', async ({ page }) => {
    await open(page, 6);
    await expect(page.locator('#sql-preview')).toHaveCount(0);
    await expect(page.locator('#trip-summary')).toContainText('4,465 trips');
    const pickups = page.getByRole('button', { name: 'Pickups', exact: true });
    const dropoffs = page.getByRole('button', { name: 'Drop-offs', exact: true });
    await dropoffs.evaluate(button => {
        (button as HTMLButtonElement).click();
        button.parentElement!.querySelector<HTMLButtonElement>('button')!.click();
    });
    await expect(pickups).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('.autk-progress-banner')).toBeHidden();
    await expect(page.locator('#trip-summary')).toContainText('4,465 trips');
    await expect(page.getByRole('button', { name: 'Midtown', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByRole('button', { name: 'Reverse flow' })).toBeHidden();
    await dropoffs.click();
    await page.setViewportSize({ width: 320, height: 900 });
    const compact = page.getByRole('combobox', { name: 'Trip end', exact: true });
    await expect(compact).toBeVisible();
    await expect(compact).toHaveValue('dropoff');
    await expect(dropoffs).toBeHidden();
    await expect(page.locator('#trip-summary')).toContainText('4,474 trips');
    const time = page.getByRole('button', { name: /Pickup hours/ });
    const start = page.getByRole('slider', { name: 'Pickup hours minimum' });
    await expect(start).toBeHidden();
    await time.click();
    await start.fill('8');
    await start.press('Escape');
    await expect(start).toBeHidden();
    await expect(time).toContainText('08:00–24:00');
    await expect(page.locator('#trip-summary')).toContainText('3,693 trips');
    await page.setViewportSize({ width: 1200, height: 900 });
    await expect(compact).toBeHidden();
    await expect(dropoffs).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('#trip-summary')).toContainText('3,693 trips');
    await page.getByRole('button', { name: 'Clear areas', exact: true }).click();
    await expect(page.locator('#trip-summary')).toContainText('12,512 trips');
    await expect(page.locator('#duration-status')).toHaveText('Trips · 12,512 of 15,000');
});

test('UI06 keeps the Midtown preset when a second region is drawn', async ({ page }) => {
    await open(page, 6);
    await page.getByTitle('Draw rectangle region', { exact: false }).click();
    const canvas = page.locator('canvas').first();
    await canvas.scrollIntoViewIfNeeded();
    const box = (await canvas.boundingBox())!;
    await page.mouse.move(box.x + box.width * 0.25, box.y + box.height * 0.68);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * 0.48, box.y + box.height * 0.86, { steps: 5 });
    await page.mouse.up();
    await expect(page.locator('#trip-summary')).toContainText('2 regions');
    const hash = new URLSearchParams(new URL(page.url()).hash.slice(1));
    expect(hash.get('regions')).toContain('Midtown');
    expect(hash.get('area')).toMatch(/^-/);
    const summary = await page.locator('#trip-summary').innerText();
    await page.reload();
    await expect(page.locator('#trip-summary')).toHaveText(summary, { timeout: 30000 });
});

test('UI06 reopens the previous UI08 taxi filter with its parameters intact', async ({ page }) => {
    await page.goto('/gallery/src/autk-ui/ui08.html?source=saved#endpoint=pickup&regions=Midtown');
    await expect(page).toHaveURL(/ui06\.html\?source=saved#.*endpoint=pickup/);
    await expect(page.locator('[data-example-status]')).toHaveAttribute('data-state', 'ready', { timeout: 45000 });
    await expect(page.getByRole('button', { name: 'Pickups', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await page.goto('/gallery/src/autk-ui/ui07.html#endpoint=dropoff&regions=Midtown');
    await expect(page).toHaveURL(/ui06\.html#.*endpoint=dropoff/);
    await expect(page.locator('#trip-summary')).toContainText('4,474 trips', { timeout: 30000 });
});

test('UI06 restores a region on reload and through browser history', async ({ page }) => {
    const midtown = '-73.994,40.746,-73.968,40.746,-73.968,40.766,-73.994,40.766,-73.994,40.746';
    await page.goto('/gallery/src/autk-ui/ui24.html#area=' + midtown);
    await expect(page).toHaveURL(/ui06.html#/);
    await expect(page.locator('[data-example-status]')).toHaveAttribute('data-state', 'ready', { timeout: 45000 });
    await expect(page.locator('#trip-summary')).toContainText('7,338 trips');
    await expect(page).toHaveURL(/area=-73/);
    await page.reload();
    await expect(page.locator('#trip-summary')).toContainText('7,338 trips', { timeout: 30000 });
    await page.getByRole('button', { name: 'Clear areas', exact: true }).click();
    await expect(page.locator('#trip-summary')).toContainText('15,000 trips');
    await page.goBack();
    await expect(page.locator('#trip-summary')).toContainText('7,338 trips');
});

test('UI06 restores both endpoints and direction of a saved flow', async ({ page }) => {
    const midtown = '-73.994,40.746,-73.968,40.746,-73.968,40.766,-73.994,40.766,-73.994,40.746';
    const lower = '-74.015,40.703,-73.988,40.703,-73.988,40.728,-74.015,40.728,-74.015,40.703';
    const hash = new URLSearchParams({ flows: midtown + '|' + lower, arrows: '-73.981,40.756,-74.001,40.715' });
    await page.goto('/gallery/src/autk-ui/ui10.html#' + hash);
    await expect(page).toHaveURL(/ui06.html#/);
    await expect(page.locator('[data-example-status]')).toHaveAttribute('data-state', 'ready', { timeout: 45000 });
    const reverse = page.getByRole('button', { name: 'Reverse flow' });
    await expect(reverse).toBeVisible();
    await expect(page.getByRole('button', { name: 'Pickups', exact: true })).toBeHidden();
    await expect(page.locator('#trip-summary')).toContainText('338 trips');
    await reverse.click();
    await expect(page.locator('#trip-summary')).toContainText('328 trips');
    await reverse.click();
    await expect(page.locator('#trip-summary')).toContainText('338 trips');
});
