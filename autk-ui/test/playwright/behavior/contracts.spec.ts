import { test, expect } from '../test';
import { load, audit } from '../helpers';

test('native controls edit the same settings', async ({ page }) => {
  await load(page, 'fields');
  const day = page.getByLabel('Survey date');
  await expect(day).toHaveValue('2026-07-07');
  await day.fill('2026-07-21');
  await day.blur();
  expect(await page.evaluate(() => (window as any).view.value.day)).toBe('2026-07-21');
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
  await page.keyboard.press('Tab');
  await expect(dialog.getByRole('button', { name: 'Close Settings' })).toBeFocused();
  await page.keyboard.press('Shift+Tab');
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
  await expect(trigger).toHaveAttribute('aria-expanded', 'false');
  await trigger.press('Enter');
  await expect(trigger).toHaveAttribute('aria-expanded', 'true');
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

test('nested navigation keeps edits local and restores keyboard focus and controls', async ({ page }) => {
  await load(page, 'compositions');
  const button = (name: string) => page.getByRole('button', { name });
  await page.getByLabel('Visible').check();
  await expect(button('Export')).toBeDisabled();
  await button('Show buildings').press('Enter');
  await button('Building 1428').press('Enter');
  await button('Edit Height').press('Enter');
  const input = page.getByLabel('Proposed height');
  await expect(input).toBeFocused();
  await input.fill('75');
  await input.press('Escape');
  await expect(button('Edit Height')).toBeFocused();
  await button('Edit Height').press('Enter');
  await expect(input).toHaveValue('45');
  await input.fill('0');
  await button('Apply').click();
  await expect(input).toBeVisible();
  await input.fill('80');
  await button('Apply').click();
  await expect(page.getByText('80 m')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(button('Building 1428')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(button('Show buildings')).toBeFocused();
  await expect(page.getByLabel('Visible')).toBeChecked();
  await expect(page.getByText('+6 pp')).toBeVisible();
});

test('a bound drawer shares width but remembers heights per visible tab and disclosure', async ({ page }) => {
  async function mount() {
    await load(page, 'catalog');
    await page.locator('#example').evaluate(host => {
      host.innerHTML = `<aside class="autk-drawer" data-side="right" aria-label="Details">
        <button>Close</button>
        <section role="tabpanel" id="charts" style="flex:none">
          <div style="height:180px"></div>
          <details><summary>Weights</summary><div style="height:110px"></div></details>
        </section>
        <section role="tabpanel" id="settings" style="height:270px;flex:none" hidden></section>
      </aside>`;
      (window as any).ui.bindDrawer({
        element: host.querySelector('aside'), closeButton: host.querySelector('button'),
        open: true, resizable: true, sizeKey: 'test.inspector',
      });
    });
  }
  await mount();
  const drawer = page.locator('.autk-drawer');
  const height = () => drawer.evaluate((el: HTMLElement) => el.offsetHeight);
  const grip = page.getByRole('separator', { name: /Resize height/ });
  const natural = await height();
  await page.getByRole('separator', { name: 'Resize Details' }).press('ArrowLeft');
  await grip.press('ArrowDown');
  const preferred = await height();
  expect(preferred).toBe(natural + 16);
  const weights = page.locator('summary');
  await weights.click();
  await expect.poll(height).toBe(natural + 110);
  await grip.press('ArrowDown');
  await weights.click();
  await expect.poll(height).toBe(preferred);
  await drawer.evaluate(el => {
    el.querySelector<HTMLElement>('#charts')!.hidden = true;
    el.querySelector<HTMLElement>('#settings')!.hidden = false;
  });
  await expect.poll(height).toBeGreaterThan(preferred);
  expect(await drawer.evaluate((el: HTMLElement) => el.offsetWidth)).toBe(376);
  await page.reload();
  await mount();
  await expect.poll(height).toBe(preferred);
  await grip.press('Enter');
  await expect.poll(height).toBe(natural);
  await weights.click();
  await expect.poll(height).toBe(preferred + 110);
});

test('sticky content leaves the drawer width handle visible and draggable', async ({ page }) => {
  await load(page, 'catalog');
  await page.locator('#example').evaluate(host => {
    host.innerHTML = `<aside class="autk-drawer" data-side="right" aria-label="Inspector">
      <div class="autk-panel">
        <button>Close</button>
        <div class="autk-drawer-body" data-flush="true">
          <table style="width:100%"><tbody><tr>
            <td style="position:sticky;left:0;z-index:2;height:260px;background:white">Place</td>
          </tr></tbody></table>
        </div>
      </div>
    </aside>`;
    (window as any).ui.bindDrawer({
      element: host.querySelector('aside'), closeButton: host.querySelector('button'),
      open: true, resizable: true,
    });
  });
  const drawer = page.locator('.autk-drawer');
  const width = () => drawer.evaluate((el: HTMLElement) => el.offsetWidth);
  const initial = await width();
  const handle = page.getByRole('separator', { name: 'Resize Inspector' });
  const grip = (await handle.boundingBox())!;
  const cell = (await drawer.locator('td').boundingBox())!;
  expect(cell.x).toBeGreaterThanOrEqual(grip.x + grip.width);
  const x = grip.x + grip.width / 2;
  const y = grip.y + grip.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x - 40, y);
  await page.mouse.up();
  await expect.poll(width).toBe(initial + 40);
  await handle.press('Enter');
  await expect.poll(width).toBe(initial);
  await handle.press('ArrowLeft');
  await expect.poll(width).toBe(initial + 16);
  await handle.dblclick();
  await expect.poll(width).toBe(initial);
});

test('canceling a resize returns the drawer to its original width', async ({ page }) => {
  await load(page, 'compositions');
  const drawer = page.locator('.autk-drawer');
  const width = () => drawer.evaluate((el: HTMLElement) => el.offsetWidth);
  const handle = page.getByRole('separator', { name: 'Resize Inspector' });
  const initial = await width();
  const grip = (await handle.boundingBox())!;
  const x = grip.x + grip.width / 2;
  const y = grip.y + grip.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  try {
    await page.mouse.move(x - 40, y);
    await expect.poll(width).toBe(initial + 40);
    await handle.dispatchEvent('pointercancel');
    await expect.poll(width).toBe(initial);
    await page.mouse.move(x - 80, y);
  } finally {
    await page.mouse.up();
  }
  await expect.poll(width).toBe(initial);
  await expect(handle).toHaveAttribute('aria-valuenow', String(initial));
});

test('manual drawer sizes persist through reflow and Enter restores natural height', async ({ page }) => {
  await load(page, 'compositions');
  const handle = page.getByRole('separator', { name: /Resize height/ });
  const drawer = page.locator('.autk-drawer');
  const height = () => drawer.evaluate((el: HTMLElement) => el.offsetHeight);
  await page.evaluate(() => document.fonts.ready);
  const natural = await height();
  await handle.press('ArrowDown');
  expect(await height()).toBe(natural + 16);
  await page.evaluate(() => (window as any).mounted.drawer.restoreSize({ width: 415, height: 580 }));
  expect(await height()).toBe(580);
  expect(await drawer.evaluate((el: HTMLElement) => el.offsetWidth)).toBe(415);
  await page.setViewportSize({ width: 850, height: 360 });
  await expect.poll(height).toBeLessThanOrEqual(360);
  await page.setViewportSize({ width: 1100, height: 840 });
  await expect.poll(height).toBe(580);
  await page.evaluate(() => (window as any).mounted.drawer.restoreSize());
  await handle.press('Home');
  expect(await height()).toBeLessThan(natural);
  const overflow = () => page.locator('.autk-drawer-body').evaluate((el) => el.scrollHeight - el.clientHeight);
  expect(await overflow()).toBeGreaterThan(0);
  await handle.press('Enter');
  expect(await height()).toBe(natural);
  expect(await overflow()).toBeLessThanOrEqual(1);
});
