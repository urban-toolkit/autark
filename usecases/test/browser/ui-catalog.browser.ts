import { afterEach, expect, it } from 'vitest';
import { choice, choices, flag, text } from '@urban-toolkit/autk-ui';
import * as ui from '@urban-toolkit/autk-ui/dom';
import '@urban-toolkit/autk-ui/styles.css';

afterEach(() => document.body.replaceChildren());

function press(key: string, shiftKey = false) {
  const event = new KeyboardEvent('keydown', { key, shiftKey, bubbles: true, cancelable: true });
  document.activeElement!.dispatchEvent(event);
  return event.defaultPrevented;
}

it('synchronizes native fields, isolates radio groups and detaches bindings', () => {
  const view = choices({
    mode: choice(['A', 'B'], 'A'),
    active: flag(),
    fill: text({ fallback: '#dd7722' }),
  });
  const a = ui.radioGroup(view, 'mode', { label: 'A' });
  const b = ui.radioGroup(view, 'mode', { label: 'B', disabled: (state) => state.active });
  const control = ui.switch(view, 'active', { label: 'Lock B' });
  const fill = ui.colorInput(view, 'fill', { label: 'Fill' });
  const group = ui.fieldGroup({ label: 'Layer', fields: [a, b, control, fill] });
  document.body.append(group.element);
  expect(group.legend.textContent).toBe('Layer');
  expect(a.inputs[0].name).not.toBe(b.inputs[0].name);
  b.inputs[1].click();
  expect(view.value.mode).toBe('B');
  expect(a.inputs[1].checked && b.inputs[1].checked).toBe(true);
  expect(control.input.getAttribute('role')).toBe('switch');
  control.input.click();
  expect(b.inputs[0].matches(':disabled')).toBe(true);
  expect(fill.input.value).toBe('#dd7722');
  fill.input.value = '#ee3333';
  fill.input.dispatchEvent(new Event('change'));
  expect(view.value.fill).toBe('#ee3333');
  for (const item of [a, b, control, fill]) item.dispose();
  a.inputs[0].click();
  expect(view.value.mode).toBe('B');
});

it('keeps a nested command menu keyboard accessible and returns focus one layer at a time', () => {
  const launch = document.createElement('button');
  const modal = ui.modal({ title: 'Layers' });
  let selected = '';
  const commands = ui.dropdownButton({
    label: 'Style',
    items: ['Light', 'Hidden', 'Dark'].map((label) => ({
      label,
      disabled: label === 'Hidden',
      onClick: () => {
        selected = label;
      },
    })),
  });
  modal.body.append(commands.element);
  document.body.append(launch, modal.element);
  launch.focus();
  modal.setOpen(true);
  commands.trigger.focus();
  press('ArrowUp');
  expect(commands.trigger.getAttribute('aria-haspopup')).toBe('menu');
  expect(commands.trigger.getAttribute('aria-expanded')).toBe('true');
  const [first, , last] = commands.menu.buttons;
  expect(document.activeElement).toBe(last);
  press('ArrowUp');
  expect(document.activeElement).toBe(first);
  press('End');
  expect(document.activeElement).toBe(last);
  expect(press('Escape')).toBe(true);
  expect(modal.isOpen()).toBe(true);
  expect(document.activeElement).toBe(commands.trigger);
  commands.trigger.click();
  last.click();
  expect(selected).toBe('Dark');
  expect(commands.isOpen()).toBe(false);
  commands.trigger.click();
  press('Tab', true);
  expect(document.activeElement).toBe(commands.trigger);
  expect(commands.isOpen()).toBe(false);
  press('Escape');
  expect(document.activeElement).toBe(launch);
  commands.dispose();
  modal.dispose();
});

it('uses the host bounds, flips near edges, and releases outside dismissal and trigger attributes', () => {
  const host = document.createElement('div');
  host.style.cssText = 'position:relative;width:320px;height:210px';
  const anchor = document.createElement('button');
  anchor.textContent = 'More';
  anchor.style.cssText = 'position:absolute;bottom:2px;right:2px';
  anchor.setAttribute('aria-controls', 'existing');
  const pop = ui.popover({ anchor, widthPx: 180, placement: 'bottom-start', toggleOnClick: true });
  pop.body.textContent = 'A long enough message to require two lines.';
  host.append(anchor, pop.element);
  document.body.append(host);
  anchor.click();
  const bounds = () => pop.element.getBoundingClientRect();
  expect(bounds().bottom).toBeLessThan(anchor.getBoundingClientRect().top);
  expect(bounds().right).toBeLessThan(host.getBoundingClientRect().right);
  anchor.style.cssText = 'position:absolute;left:0;top:0';
  window.dispatchEvent(new Event('resize'));
  expect(bounds().top).toBeGreaterThan(anchor.getBoundingClientRect().bottom);
  host.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
  expect(pop.isOpen()).toBe(false);
  pop.dispose();
  expect(anchor.getAttribute('aria-controls')).toBe('existing');
  anchor.click();
  expect(pop.isOpen()).toBe(false);
});

it('retains a tooltip description and closes the hint before its parent drawer', () => {
  const drawer = ui.drawer({ title: 'Data', open: true, escape: true });
  const anchor = document.createElement('button');
  anchor.setAttribute('aria-describedby', 'prior');
  const hint = ui.tooltip({ anchor, text: 'Open data' });
  document.body.append(drawer.element);
  drawer.body.append(anchor);
  anchor.focus();
  expect(hint.element.getAttribute('role')).toBe('tooltip');
  expect(hint.element.hidden).toBe(false);
  expect(anchor.getAttribute('aria-describedby')).toBe('prior ' + hint.element.id);
  press('Escape');
  expect(hint.element.hidden).toBe(true);
  expect(drawer.isOpen()).toBe(true);
  press('Escape');
  expect(drawer.isOpen()).toBe(false);
  hint.dispose();
  expect(anchor.getAttribute('aria-describedby')).toBe('prior');
  drawer.dispose();
});

it('preserves native semantics and escapes user-supplied summary values', () => {
  const payload = '<b>Downtown</b>';
  const metric = ui.stat({ label: 'Area', value: payload });
  const grid = ui.kpiGrid([metric]);
  expect(grid.element.firstChild).toBe(metric.element);
  const table = ui.table({ caption: 'Details', columns: ['Name', 'Count'], rows: [[payload, 0]] });
  const path = ui.breadcrumb([{ label: 'Home', href: '#' }, { label: 'Details' }]);
  const items = ui.list([payload, table], { ordered: true });
  const notes = ui.accordion(
    [
      { title: 'Rows', content: items, open: true },
      { title: 'Metadata', content: ui.keyValue([{ label: 'Name', value: payload }]) },
    ],
    { exclusive: true },
  );
  document.body.append(path.element, notes.element, grid.element);
  expect(document.querySelector('b')).toBeNull();
  expect(path.element.querySelector('[aria-current="page"]')!.textContent).toBe('Details');
  expect(items.element.tagName).toBe('OL');
  expect(table.table.caption!.textContent).toBe('Details');
  expect(table.table.querySelectorAll('th[scope="col"]')).toHaveLength(2);
  expect(table.body.rows[0].cells[0].textContent).toBe(payload);
  notes.sections[1].open = true;
  expect(notes.sections[0].open).toBe(false);
  expect(ui.alert({ message: 'Failed', tone: 'error' }).element.getAttribute('role')).toBe('alert');
  expect(ui.alert({ message: 'Saved' }).element.getAttribute('role')).toBe('status');
});
