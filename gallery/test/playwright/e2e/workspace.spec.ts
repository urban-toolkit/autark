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

for (const n of [5, 6, 17, 19, 22]) {
    test('UI' + String(n).padStart(2, '0') + ' keeps the same brush and chart instances through layout changes', async ({ page }) => {
        await open(page, n);
        await brush(page);
        const selected = await page.locator('#reading').innerText();
        expect(selected).toContain('km²');
        const original = await page.locator('#plotScatter').elementHandle();
        if (n === 5) {
            await page.getByRole('tab').first().press('ArrowRight');
            await expect(page.locator('#plotHistogram rect.autkMark').first()).toBeVisible();
            await page.getByRole('tab').last().press('ArrowLeft');
        } else if (n === 19) {
            const move = page.getByLabel('Move Area histogram');
            await move.selectOption('bottom');
            await expect(page.locator('[data-workspace-region="bottom"] #plotHistogram')).toBeVisible();
            await page.getByText('Restore layout').click();
            await expect(move).toHaveValue('right');
        } else if (n === 22) {
            const handle = page.getByRole('separator', { name: 'Chart width' });
            const before = Number(await handle.getAttribute('aria-valuenow'));
            await handle.press('ArrowLeft');
            await expect(handle).toHaveAttribute('aria-valuenow', String(before + 16));
        } else if (n === 17) {
            await page.getByText('About these measurements').focus();
        }
        await narrow(page);
        if (n === 17) await expect(page.getByText('About these measurements')).toBeFocused();
        expect(await original!.evaluate(node => node.isConnected)).toBe(true);
        await expect(page.locator('#reading')).toHaveText(selected);
        await expect(page.locator('.autkBrush .selection').first()).toBeVisible();
        if (n === 22) {
            await page.reload();
            await expect(page.getByRole('separator', { name: 'Chart width' })).toHaveAttribute('aria-valuenow', '456');
        }
    });
}

test('UI02 clears the shared selection without erasing the originating brush early', async ({ page }) => {
    await open(page, 2);
    await brush(page);
    await expect(page.locator('#tools output')).toContainText('selected');
    await page.getByText('Clear selection').click();
    await expect(page.locator('.autkBrush .selection')).toBeHidden();
    await expect(page.locator('#tools output')).toHaveText('All neighborhoods');
});

test('UI08 reopens a brush at a new width and still resolves legacy links', async ({ page }) => {
    await open(page, 8, '#brushed=0,3&hideLayer=1');
    await expect(page.locator('#tools output')).toHaveText('2 selected');
    await page.getByText('Reset view').click();
    await brush(page);
    await expect(page).toHaveURL(/brushed=MN/);
    const selection = await page.locator('#tools output').innerText();
    await page.setViewportSize({ width: 390, height: 900 });
    await page.reload();
    await expect(page.locator('#tools output')).toHaveText(selection);
    await expect(page.locator('.autkBrush .selection')).toBeVisible();
    await narrow(page);
});

test('UI04 pins the MN06 measurement and dismisses the drawer', async ({ page }) => {
    await open(page, 4);
    await page.locator('rect.autkMark').filter({ hasText: 'MN06' }).click();
    await page.mouse.move(0, 0);
    const drawer = page.locator('.autk-drawer');
    await expect(drawer).toHaveAttribute('data-open', 'true');
    await expect(drawer).toContainText('0.70 km²');
    await expect(drawer).toContainText('5');
    await page.keyboard.press('Escape');
    await expect(drawer).toHaveAttribute('data-open', 'false');
    await expect(page.getByRole('button', { name: 'MN06' })).toBeFocused();
});

test('UI11 compares measured medians and links a district back to the chart', async ({ page }) => {
    await open(page, 11);
    await page.locator('#comparison summary').first().click();
    await expect(page.locator('tr').filter({ hasText: 'MN06' })).toContainText('0.70 km²');
    await expect(page.locator('tr').filter({ hasText: 'MN64' })).toContainText('3.56 km²');
    await page.locator('#comparison summary').last().click();
    await page.locator('#comparison button').filter({ hasText: 'MN64' }).click();
    await expect(page.locator('#comparison')).toContainText('MN64 · 1');
});

for (const n of [12, 16]) {
    test('UI' + n + ' changes airport routes by keyboard and returns focus on Escape', async ({ page }) => {
        await open(page, n);
        const trigger = page.getByRole('button', { name: n === 12 ? 'Destination' : 'Choose a zone', exact: true });
        await trigger.click();
        await page.keyboard.press('End');
        await page.keyboard.press('Escape');
        await expect(trigger).toBeFocused();
        await expect(page.locator('#taxi-route-status')).toHaveText('5,684 trips');
        await trigger.click();
        await page.keyboard.press('Home');
        await page.keyboard.press('ArrowDown');
        await page.keyboard.press('Enter');
        await expect(page.locator('#taxi-destination')).toHaveText('Midtown East');
        await page.getByLabel('Previous drop-off zone').click();
        await expect(page.locator('#taxi-hours-status')).toHaveText('All hours · 2,426 JFK · 3,258 LaGuardia');
    });
}

test('UI01 restores the chosen band and palette without a history step for each camera move', async ({ page }) => {
    await open(page, 1);
    await page.getByLabel('Band', { exact: true }).selectOption('3');
    await page.getByText('Magma', { exact: true }).click();
    await expect(page).toHaveURL(/palette=magma/);
    await expect(page.locator('#sample-values strong')).toHaveText('Near infrared 5440');
    await page.reload();
    await expect(page.locator('#sample-values strong')).toHaveText('Near infrared 5440');
    await page.goBack();
    await expect(page.getByText('Viridis', { exact: true })).toHaveAttribute('aria-pressed', 'true');
});

test('UI07 changes image opacity independently of the sampled digital numbers', async ({ page }) => {
    await open(page, 7);
    await page.getByText('Display', { exact: true }).first().click();
    await page.getByRole('slider', { name: 'Image opacity' }).press('Home');
    await page.keyboard.press('Escape');
    const trigger = page.getByRole('button', { name: 'Sample values', exact: true });
    await trigger.click();
    await expect(page.locator('.autk-modal-body')).toContainText('Red 376');
    await expect(page.locator('.autk-modal-body')).toContainText('Near infrared 5440');
    await page.keyboard.press('Escape');
    await expect(trigger).toBeFocused();
});

test('UI15 dismisses the band dialog before closing the outer inspector', async ({ page }) => {
    await open(page, 15);
    const trigger = page.getByRole('button', { name: 'Inspector', exact: true });
    await trigger.click();
    await page.getByText('About the bands', { exact: true }).click();
    await expect(page.getByText('Done', { exact: true })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.locator('.autk-drawer')).toHaveAttribute('data-open', 'true');
    await page.keyboard.press('Escape');
    await expect(trigger).toBeFocused();
});

test('UI13 retries the same geometry and distinguishes an empty response from failure', async ({ page }) => {
    await open(page, 13);
    const boundary = page.getByRole('button', { name: 'Neighborhood boundaries' });
    let requests = 0;
    await page.route('**/mnt_neigh_boundaries.geojson', route => ++requests === 1
        ? route.fulfill({ status: 503 }) : route.continue());
    await boundary.click();
    const retry = page.getByRole('button', { name: 'Retry' });
    await expect(retry).toBeFocused();
    await expect(page.getByText('No features in this layer')).not.toBeVisible();
    await retry.press('Enter');
    await expect(page.locator('#tools')).toContainText(/\d+ features/);
    expect(requests).toBe(2);
    await expect(boundary).toBeFocused();
    await page.route('**/mnt_neigh_centers.geojson', route => route.fulfill({ json: { type: 'FeatureCollection', features: [] } }));
    await page.getByRole('button', { name: 'Neighborhood centers' }).click();
    await expect(page.getByText('No features in this layer')).toBeVisible();
    await expect(retry).toBeHidden();
    await narrow(page);
});

test('UI09 preserves the district fields and building opacity while hidden', async ({ page }) => {
    await open(page, 9);
    const opacity = page.getByRole('spinbutton');
    await opacity.fill('47');
    await opacity.press('Tab');
    const visible = page.getByText('Show districts', { exact: true });
    await visible.click();
    await expect(opacity).toBeDisabled();
    await visible.click();
    await expect(opacity).toHaveValue('47');
    await expect(page.getByRole('slider', { name: 'Building opacity' })).toHaveValue('75');
});

test('UI14 preserves the original Salzburg inputs across tabs and resets both opacities', async ({ page }) => {
    await open(page, 14);
    const input = page.locator('#district-opacity');
    const original = await input.elementHandle();
    async function checkSlider(id: string) {
        const slider = page.locator('#' + id);
        await expect(slider).toBeVisible();
        await expect.poll(() => slider.evaluate(el => {
            const label = el.parentElement!.querySelector('label')!;
            const value = el.parentElement!.querySelector('output')!;
            const track = el.getBoundingClientRect();
            const text = label.getBoundingClientRect();
            return track.width >= 100 && text.height < 32 && text.right <= track.left &&
                track.right <= value.getBoundingClientRect().left && value.getBoundingClientRect().right <= innerWidth;
        })).toBe(true);
    }
    for (const width of [691, 320, 1200]) {
        await page.setViewportSize({ width, height: 900 });
        await checkSlider('district-opacity');
        await expect(page.getByRole('checkbox', { name: 'Borders' })).toBeVisible();
        await page.getByRole('tab', { name: 'Buildings' }).click();
        await checkSlider('opacity');
        await page.getByRole('tab', { name: 'Districts' }).click();
    }
    await input.press('End');
    await expect(page.locator('#district-opacity-value')).toHaveText('100%');
    await page.getByRole('tab', { name: 'Buildings' }).click();
    await page.locator('#opacity').press('Home');
    await page.getByRole('tab', { name: 'Districts' }).click();
    expect(await original!.evaluate(node => node.isConnected)).toBe(true);
    await page.getByText('Reset opacity').click();
    await expect(input).toHaveValue('30');
    await expect(page.locator('#opacity')).toHaveValue('75');
    await narrow(page);
});

test('UI18 keeps the selected layer in its compact toolbar', async ({ page }) => {
    await open(page, 18);
    await page.getByRole('button', { name: 'Buildings', exact: true }).click();
    await page.getByRole('slider', { name: 'Building opacity' }).press('End');
    await page.setViewportSize({ width: 320, height: 900 });
    await expect(page.getByRole('combobox', { name: 'Layer' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'More options' })).toBeVisible();
    await page.setViewportSize({ width: 1200, height: 900 });
    await expect(page.getByRole('slider', { name: 'Building opacity' })).toHaveValue('100');
});

test('UI20 switches Berlin colorings with one pinned legend', async ({ page }) => {
    await open(page, 20);
    const coloring = page.getByLabel('Coloring', { exact: true });
    for (const value of ['category-short', 'sequential', 'diverging', 'category']) {
        await coloring.selectOption(value);
        const legend = page.locator('.autk-color-key');
        await expect(legend).toHaveCount(1);
        if (value.startsWith('category')) {
            await expect(legend.locator('i')).toHaveCount(value === 'category' ? 12 : 8);
        } else {
            await expect(legend.locator('.autk-color-ramp')).toBeVisible();
        }
    }
    await page.setViewportSize({ width: 390, height: 900 });
    const pinned = page.locator('.autk-color-key[data-workspace-region="pinned"]');
    await expect(pinned).toContainText('Berlin boroughs');
    await coloring.selectOption('sequential');
    await expect(pinned.locator('.autk-color-ramp')).toBeVisible();
    await narrow(page);
});

test('UI21 compares a local draft with the hospital height estimated from eight floors', async ({ page }) => {
    await open(page, 21);
    await page.locator('canvas').first().click({ position: { x: 558, y: 147 } });
    const proposal = page.locator('#proposal');
    await expect(proposal).toContainText('27.2 m');
    await proposal.getByText('Edit proposal').click();
    await page.getByRole('button', { name: 'Edit Proposed height' }).click();
    const input = proposal.getByRole('spinbutton');
    await input.fill('-1');
    await page.getByText('Apply', { exact: true }).click();
    await expect(input).toBeVisible();
    await input.fill('30');
    await page.getByText('Apply', { exact: true }).click();
    await page.getByText('Compare heights', { exact: true }).click();
    await expect(proposal).toContainText('+2.8 m');
});

test('UI03 reverses the Midtown flow and clears the query', async ({ page }) => {
    await open(page, 3);
    await expect(page.locator('#trip-summary')).toContainText('338 trips');
    await page.getByText('Reverse flow', { exact: true }).click();
    await expect(page.locator('#trip-summary')).toContainText('328 trips');
    await page.getByText('Clear', { exact: true }).click();
    await expect(page.locator('#trip-summary')).toContainText('15,000 trips');
});

test('UI10 applies a shared endpoint and pickup interval to Midtown trips', async ({ page }) => {
    await open(page, 10);
    await expect(page.locator('#trip-summary')).toContainText('4,465 trips');
    await page.getByLabel('Trip end', { exact: true }).selectOption('dropoff');
    await expect(page.locator('#trip-summary')).toContainText('4,474 trips');
    await page.getByRole('slider', { name: /minimum/ }).fill('8');
    await expect(page.locator('#trip-summary')).toContainText('3,693 trips');
});

test('UI23 shares database startup and can reopen the same study without duplicate charts', async ({ page }) => {
    let reads = 0;
    const pending = Promise.withResolvers<void>();
    await page.route('**/manhattan-taxi-trips.csv', async route => {
        reads++;
        await pending.promise;
        await route.continue();
    });
    await page.goto('/gallery/src/autk-ui/ui23.html', { waitUntil: 'domcontentloaded' });
    await expect.poll(() => reads, { timeout: 30000 }).toBe(1);
    await page.getByText('Open trips', { exact: true }).click();
    await page.getByText('Close trips', { exact: true }).click();
    pending.resolve();
    await expect(page.locator('[data-example-status]')).toHaveAttribute('data-state', 'ready', { timeout: 45000 });
    await expect(page.locator('#tools')).toContainText('Taxi data closed');
    await expect(page.locator('.taxi-analysis')).toBeHidden();
    expect(reads).toBe(1);
    await page.getByText('Open trips', { exact: true }).click();
    await expect(page.locator('#trip-summary')).toContainText('338 trips');
    await page.getByText('Open trips', { exact: true }).click();
    expect(reads).toBe(2);
    await page.getByText('Close trips', { exact: true }).click();
    await expect(page.locator('.taxi-analysis')).toBeHidden();
    await page.getByText('Open trips', { exact: true }).click();
    await expect(page.locator('#hourly-plot svg')).toHaveCount(1);
    await expect(page.locator('.taxi-analysis')).toBeVisible();
});

test('UI24 restores a region on reload and through browser history', async ({ page }) => {
    await open(page, 24);
    await page.getByText('Add Midtown').click();
    await expect(page.locator('#trip-summary')).toContainText('7,338 trips');
    await expect(page).toHaveURL(/area=-73/);
    await page.reload();
    await expect(page.locator('#trip-summary')).toContainText('7,338 trips');
    await page.getByText('Clear areas').click();
    await expect(page.locator('#trip-summary')).toContainText('15,000 trips');
    await page.goBack();
    await expect(page.locator('#trip-summary')).toContainText('7,338 trips');
});

test('UI24 restores both endpoints and direction of a saved flow', async ({ page }) => {
    const midtown = '-73.994,40.746,-73.968,40.746,-73.968,40.766,-73.994,40.766,-73.994,40.746';
    const lower = '-74.015,40.703,-73.988,40.703,-73.988,40.728,-74.015,40.728,-74.015,40.703';
    const hash = new URLSearchParams({ flows: midtown + '|' + lower, arrows: '-73.981,40.756,-74.001,40.715' });
    await open(page, 24, '#' + hash);
    await expect(page.locator('#trip-summary')).toContainText('338 trips');
});
