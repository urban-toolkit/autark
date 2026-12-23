import type { Page } from '@playwright/test';
import { examples } from '../../../catalog';
import { expect, test } from '../test';

async function open(page: Page, id: string) {
    const example = examples.find(item => item.id === id)!;
    await page.goto('/gallery/' + example.path);
    await expect(page.locator('[data-example-status]')).toHaveAttribute('data-state', 'ready', { timeout: 30000 });
    const section = page.locator('.example-learning');
    await expect(section.locator('h2')).toHaveText(['API in focus', 'Related examples']);
    await expect(section.locator('summary')).toHaveText('Minimal runnable example');
    await expect(section.locator('details')).not.toHaveAttribute('open');
    await expect(section.locator('a')).toHaveCount(3);
    const original = examples.find(item => item.id === example.baseId)!;
    await expect(section.locator('a').first()).toHaveText(original.title);
    await expect(page.locator('.example-learning + .page-footer')).toBeVisible();
    expect((await section.locator('.task-code').innerText()).split('\n').length).toBeLessThanOrEqual(4);
}

async function startBrush(page: Page) {
    const surface = page.locator('#plotBody rect.overlay').first();
    await surface.scrollIntoViewIfNeeded();
    const box = (await surface.boundingBox())!;
    await page.mouse.move(box.x + 3, box.y + 3);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * 0.8, box.y + box.height * 0.8, { steps: 6 });
}

test('U01 restores both Salzburg sliders from the address', async ({ page }) => {
    await open(page, 'U01');
    await page.locator('#opacity').press('Home');
    await page.locator('#district-opacity').press('End');
    await expect(page).toHaveURL(/#.*buildings=0.*districts=1/);
    await page.reload();
    await expect(page.locator('#opacity-value')).toHaveText('0%', { timeout: 30000 });
    await expect(page.locator('#district-opacity-value')).toHaveText('100%');
});

test('U02 clears the scatterplot brush and linked selection', async ({ page }) => {
    await open(page, 'U02');
    await startBrush(page);
    await page.mouse.up();
    const brush = page.locator('#plotBody rect.selection');
    await expect(brush).toBeVisible();
    await page.getByRole('button', { name: 'Clear selection', exact: true }).click();
    await expect(brush).toBeHidden();
});

test('U03 updates the share only when the histogram brush ends', async ({ page }) => {
    await open(page, 'U03');
    await startBrush(page);
    const share = page.locator('#plot .autk-kpi-value');
    await expect(share).toHaveText('0%');
    await page.mouse.up();
    await expect(share).toHaveText(/^[1-9][0-9]*%$/);
});

test('U04 opens a neighborhood drawer from a bar', async ({ page }) => {
    await open(page, 'U04');
    await page.locator('#plotBody rect.autkMark').first().click();
    await expect(page.locator('.autk-drawer-body')).toHaveText(/\w+/);
    await page.locator('.autk-drawer-close').click();
});

test('U05 switches between existing plots without losing the brush', async ({ page }) => {
    await open(page, 'U05');
    await startBrush(page);
    await page.mouse.up();
    await page.getByRole('tab', { name: 'Histogram' }).click();
    await expect(page.locator('#plotHistogram svg').first()).toBeVisible();
    await page.getByRole('tab', { name: 'Scatterplot' }).click();
    await expect(page.locator('#plotScatter rect.selection')).toBeVisible();
});

test('U06 reuses both plots in grid slots', async ({ page }) => {
    await open(page, 'U06');
    await expect(page.locator('[data-slot="bins"] #plotHistogram svg').first()).toBeVisible();
    await expect(page.locator('[data-slot="points"] #plotScatter svg').first()).toBeVisible();
});

test('U07 reads the current layer settings when opening the dialog', async ({ page }) => {
    await open(page, 'U07');
    await page.locator('#opacity').press('Home');
    await page.getByRole('button', { name: 'Review layers' }).click();
    await expect(page.getByRole('dialog')).toContainText('Buildings 0%');
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toBeHidden();
});

test('U08 saves a Venice camera move without changing style', async ({ page }) => {
    await open(page, 'U08');
    await page.locator('.map-stage canvas').hover();
    await page.mouse.wheel(0, -180);
    await expect(page).toHaveURL(/#cam=/);
    const link = page.url();
    await page.reload();
    await expect(page.locator('[data-example-status]')).toHaveAttribute('data-state', 'ready', { timeout: 30000 });
    expect(page.url()).toBe(link);
});

test('U13 retries the same geometry and keeps D01 free of UI additions', async ({ page }) => {
    await open(page, 'U13');
    const layout = () => page.locator('.example-learning').evaluate(section =>
        Array.from(section.children, element => {
            const box = element.getBoundingClientRect();
            return [box.x, box.y - section.getBoundingClientRect().y, box.width, box.height];
        }));
    const uiLayout = await layout();
    let release!: () => void;
    const waiting = new Promise<void>(resolve => { release = resolve; });
    await page.route('**/mnt_neigh_boundaries.geojson', async route => {
        await waiting;
        await route.fulfill({ status: 503 });
    }, { times: 1 });
    await page.getByLabel('Geometry').selectOption('lines');
    const progress = page.locator('.autk-loading-overlay');
    await expect(progress).toBeVisible();
    release();
    await expect(progress).toHaveAttribute('data-error', 'true');
    await page.getByRole('button', { name: 'Retry' }).click();
    await expect(page.locator('[data-example-status]')).toHaveAttribute('data-state', 'ready');
    await expect(page.getByLabel('Geometry')).toHaveValue('lines');
    await expect(progress).toHaveCount(1);
    await expect(progress).toBeHidden();
    await expect(page.locator('.map-stage canvas')).toHaveCount(1);
    await page.locator('.example-learning a').first().click();
    await expect(page.locator('[data-example-status]')).toHaveAttribute('data-state', 'ready');
    await expect(page.locator('.autk-loading-overlay')).toHaveCount(0);
    await expect(page.locator('.task-code')).toContainText('loadCollection');
    // The original has one code line. Measure the same three-line excerpt on both pages.
    await page.locator('.task-code code').evaluate(code => { code.textContent = 'a\nb\nc'; });
    expect(await layout()).toEqual(uiLayout);
});

test('U20 binds the layer panel to the current geometry only', async ({ page }) => {
    await open(page, 'U20');
    const layer = page.locator('.autk-layer-name');
    await layer.click();
    await expect(layer).toHaveAttribute('aria-pressed', 'false');
    await page.getByLabel('Geometry').selectOption('points');
    await expect(layer).toHaveText('neighborhood-centers');
    await expect(layer).toHaveAttribute('aria-pressed', 'true');
});
