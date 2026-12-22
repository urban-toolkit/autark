import { expect, test, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

async function load(page: Page, fixture: string) {
  await page.goto('/test/browser/#' + fixture);
  await expect(page.locator('#example')).toHaveAttribute('data-ready', 'true');
}

async function audit(page: Page) {
  const { violations } = await new AxeBuilder({ page }).analyze();
  const problems = violations.map((rule) => [rule.id, rule.nodes.map((node) => [node.target, node.failureSummary])]);
  expect(problems).toEqual([]);
}

for (const fixture of ['fields', 'catalog', 'layers', 'floating', 'feedback', 'workspace']) {
  test(fixture + ' accessibility and responsive bounds', async ({ page }) => {
    await load(page, fixture);
    await audit(page);
    await page.setViewportSize({ width: 360, height: 760 });
    await audit(page);
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
  });
}

test('native controls edit the same settings', async ({ page }) => {
  await load(page, 'fields');
  await page.getByRole('switch').press('Space');
  await expect(page.getByRole('checkbox', { name: 'Enabled' })).toBeChecked();
  await page.getByRole('radio', { name: 'Proposed' }).check();
  await expect(page.getByRole('combobox')).toHaveValue('Proposed');
  await expect(page.getByRole('button', { name: 'Proposed' })).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('slider', { name: 'Weight slider' }).press('ArrowRight');
  await expect(page.getByRole('spinbutton')).toHaveValue('51');
  await page.getByRole('button', { name: 'Parks' }).click();
  await expect(page.getByRole('listbox')).toHaveValues(['Roads', 'Parks']);
  await page.getByRole('textbox', { name: 'District' }).fill('New York');
  await expect(page.getByRole('textbox', { name: 'District' })).toHaveAccessibleDescription('Type a short name');
});

test('keyboard selection, disabled commands, tabs and focus return', async ({ page }) => {
  await load(page, 'catalog');
  const trigger = page.getByRole('button', { name: 'Choose' });
  await trigger.press('ArrowDown');
  const popup = page.getByRole('menu', { name: 'Choose' });
  await expect(popup.getByText('North')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(popup.getByText('East')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(trigger).toBeFocused();
  await expect(popup).toBeHidden();
  await page.getByRole('tab', { name: 'Existing' }).press('End');
  await expect(page.getByRole('tabpanel')).toContainText('Future');
  await expect(page.getByRole('columnheader')).toHaveCount(2);
  await page.getByText('Other districts').press('Enter');
  await expect(page.getByRole('menu', { name: 'More' })).toBeHidden();
});

test('a tooltip, menu, modal and drawer each consume one Escape', async ({ page }) => {
  await load(page, 'layers');
  const launch = page.getByRole('button', { name: 'Inspector', exact: true });
  await launch.press('Enter');
  const settings = page.getByRole('button', { name: 'Settings' });
  await settings.press('Enter');
  const dialog = page.getByRole('dialog', { name: 'Settings' });
  await expect(dialog).toBeVisible();
  await expect(launch).toHaveJSProperty('inert', true);
  await launch.evaluate((element) => (element as HTMLElement).focus());
  await audit(page);
  await expect(dialog.getByRole('button', { name: 'Close Settings' })).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(dialog.getByRole('button', { name: 'Region' })).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('tooltip')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('tooltip')).toBeHidden();
  await expect(page.getByRole('menu')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog.getByRole('button', { name: 'Region' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(settings).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(launch).toBeFocused();
});

test('anchor loss closes an open layer and releases the trigger', async ({ page }) => {
  await load(page, 'layers');
  const trigger = page.getByRole('button', { name: 'Details' });
  await trigger.press('Enter');
  await expect(page.getByRole('dialog')).toBeVisible();
  await audit(page);
  await trigger.evaluate((element) => element.remove());
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('feedback can be canceled and reduced motion suppresses the loader', async ({ page }) => {
  await load(page, 'feedback');
  await expect(page.getByRole('alert')).toHaveText('Unable to save');
  await page.getByRole('button', { name: 'Cancel' }).click();
  await expect(page.getByRole('status')).toHaveCount(0);
  await page.evaluate(() => (window as any).mounted.spinner.show());
  await expect(page.getByRole('status')).toContainText('Loading districts');
  await expect(page.locator('.autk-loading-spinner')).toHaveCSS('animation-name', 'none');
  await audit(page);
});

test.describe('touch input', () => {
  test.use({ hasTouch: true, viewport: { width: 390, height: 800 } });
  test('a bottom toolbar opens readable choices immediately above its field', async ({ page }) => {
    await load(page, 'fields');
    const control = page.getByRole('combobox', { name: 'Scenario' });
    await control.evaluate((el) => {
      const bar = document.createElement('div');
      bar.className = 'autk-bar';
      bar.style.cssText = 'position:fixed;bottom:12px;left:12px;overflow:hidden';
      document.body.append(bar);
      bar.append(el);
    });
    await expect(page.getByRole('listbox')).not.toHaveCSS('appearance', 'base-select');
    const supportsPicker = await page.evaluate(() =>
      CSS.supports('(appearance: base-select) and selector(select::picker(select))'),
    );
    if (!supportsPicker) {
      await control.selectOption('Proposed');
    } else {
      await control.tap();
      const option = control.locator('option').last();
      await expect(option).toBeVisible();
      const field = (await control.boundingBox())!;
      const row = (await option.boundingBox())!;
      expect(row.height).toBeGreaterThanOrEqual(32);
      expect(Math.abs(row.x - field.x)).toBeLessThan(10);
      const distance = field.y - row.y - row.height;
      expect(distance).toBeGreaterThanOrEqual(0);
      expect(distance).toBeLessThan(12);
      await expect(option).toHaveCSS('font-size', '14px');
      await option.tap();
    }
    await expect(page.getByRole('radio', { name: 'Proposed' })).toBeChecked();
  });

  test('a compact picker at the right edge keeps short steps on one line', async ({ page }) => {
    await load(page, 'floating');
    const control = page.getByRole('combobox', { name: 'Scenario' });
    await control.evaluate((el) => {
      const bar = document.createElement('div');
      bar.className = 'autk-bar';
      bar.style.cssText = 'position:fixed;top:50px;right:10px';
      document.body.append(bar);
      bar.append(el);
      el.replaceChildren(new Option('1 City'), new Option('2 Local'), new Option('3 Impact'));
    });
    if (!(await control.evaluate((el) => getComputedStyle(el).appearance === 'base-select'))) return;
    await control.tap();
    const options = control.locator('option');
    await expect(options.last()).toBeVisible();
    const first = (await options.first().boundingBox())!;
    const last = (await options.last().boundingBox())!;
    expect(last.height).toBe(first.height);
    expect(last.x + last.width).toBeLessThanOrEqual(390);
    await page.keyboard.press('Escape');
  });

  test('a tap edits a shared value', async ({ page }) => {
    await load(page, 'fields');
    await page.getByRole('switch').tap();
    await expect(page.getByRole('checkbox', { name: 'Enabled' })).toBeChecked();
  });
});

test('Escape closes a select before its containing popover', async ({ page }) => {
  await load(page, 'layers');
  const trigger = page.getByRole('button', { name: 'Details' });
  await trigger.click();
  const panel = page.getByRole('dialog', { name: 'Details' });
  await panel.evaluate((el) => {
    const { ui, view } = window as any;
    el.append(ui.select(view, 'mode', { label: 'Scenario' }).element);
  });
  const field = panel.getByRole('combobox');
  if (await field.evaluate((el) => getComputedStyle(el).appearance === 'base-select')) {
    await field.click();
    await expect(field.locator('option').first()).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(panel).toBeVisible();
    await expect(field.locator('option').first()).toBeHidden();
  } else await field.focus();
  await page.keyboard.press('Escape');
  await expect(trigger).toBeFocused();
});

test('a custom modal waits for insertion and preserves existing inert siblings', async ({ page }) => {
  await load(page, 'layers');
  const result = await page.evaluate(async () => {
    const { ui } = window as any;
    const host = document.getElementById('example')!;
    const saved = document.createElement('div');
    saved.inert = true;
    const late = document.createElement('button');
    const element = document.createElement('div');
    const layer = ui.bindOverlay({ element, modal: true, open: true });
    host.append(saved);
    await new Promise((resolve) => setTimeout(resolve, 0));
    host.append(element);
    await Promise.resolve();
    host.append(late);
    await Promise.resolve();
    const during = [document.activeElement === element, saved.inert, late.inert];
    layer.dispose();
    return { during, after: [element.hidden, saved.inert, late.inert] };
  });
  expect(result).toEqual({ during: [true, true, true], after: [true, true, false] });
});
