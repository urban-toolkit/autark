import { describe, expect, it, vi } from 'vitest';
import { choice, choices, date, decimal, flag, interval, list, text } from '../../../../src/index';
import {
  buttonGroup,
  checkbox,
  dateInput,
  multiSelect,
  numberInput,
  rangeInterval,
  rowAction,
  select,
  textInput,
} from '../../../../src/dom';

describe('native controls', () => {
  it('keeps row details editable without rebinding the action', () => {
    const onClick = vi.fn();
    const row = rowAction({ label: 'Districts', detail: '4', onClick, className: 'districts' });
    expect(row.element.className).toBe('autk-btn autk-row-action districts');
    expect(row.label.textContent).toBe('Districts');
    row.detail.textContent = '5';
    row.element.dispatchEvent(new Event('click'));
    row.dispose();
    row.element.dispatchEvent(new Event('click'));
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it('syncs checkbox and select through edits, restores, and disposal', () => {
    const view = choices({ roads: flag(), mode: choice(['2d', '3d'], '2d') });
    const roads = checkbox(view, 'roads', { label: 'Roads', history: 'push' });
    const mode = select(view, 'mode', { label: 'Mode', disabled: (state) => state.roads });
    const changed = vi.fn();
    view.onChange(changed);

    roads.input.checked = true;
    roads.input.dispatchEvent(new Event('change'));
    expect(view.value.roads).toBe(true);
    expect(mode.element.disabled).toBe(true);
    expect(changed.mock.lastCall?.[2]).toEqual({ history: 'push' });

    view.restore(new URLSearchParams('mode=3d'));
    expect(mode.element.value).toBe('3d');
    expect(roads.input.checked).toBe(false);
    mode.dispose();
    mode.element.value = '2d';
    mode.element.dispatchEvent(new Event('change'));
    expect(view.value.mode).toBe('3d');
    roads.dispose();
  });

  it('preserves retained multi-select order and rejects edits below the minimum', () => {
    const view = choices({ layers: list(choice(['a', 'b', 'c'], 'a'), ['b', 'a'], { minimum: 2 }) });
    const layers = multiSelect(view, 'layers', { label: 'Layers' });
    const [a, b, c] = layers.element.options;
    c.selected = true;
    layers.element.dispatchEvent(new Event('change'));
    expect(view.value.layers).toEqual(['b', 'a', 'c']);

    a.selected = false;
    b.selected = false;
    layers.element.dispatchEvent(new Event('change'));
    expect(a.selected && b.selected).toBe(true);
    expect(view.value.layers).toEqual(['b', 'a', 'c']);
  });

  it('commits valid input, restores invalid edits, and supports optional numbers', () => {
    const view = choices({
      amount: decimal({ min: 0, max: 10, fallback: null }),
      name: text({ maxLength: 4 }),
      day: date({ fallback: '2024-06-21' }),
    });
    const amount = numberInput(view, 'amount', { label: 'Amount' }).input;
    const name = textInput(view, 'name', { label: 'Name', commit: 'input' }).input;
    const day = dateInput(view, 'day', { label: 'Day' }).input;

    amount.value = '2.5';
    amount.dispatchEvent(new Event('input'));
    expect(view.value.amount).toBeNull();
    amount.dispatchEvent(new Event('change'));
    expect(view.value.amount).toBe(2.5);
    amount.value = '';
    amount.dispatchEvent(new Event('change'));
    expect(view.value.amount).toBeNull();

    name.value = 'Site';
    name.dispatchEvent(new Event('input'));
    expect(view.value.name).toBe('Site');
    name.value = 'Invalid';
    name.dispatchEvent(new Event('input'));
    name.dispatchEvent(new Event('change'));
    expect(name.value).toBe('Site');

    day.value = '2023-02-29';
    day.dispatchEvent(new Event('change'));
    expect(day.value).toBe('2024-06-21');
    day.value = '2024-02-29';
    day.dispatchEvent(new Event('change'));
    expect(view.value.day).toBe('2024-02-29');
  });

  it('keeps interval endpoints ordered and restores both sliders on state changes', () => {
    const view = choices({ extent: interval({ min: 0, max: 10, fallback: [2, 8] }) });
    const range = rangeInterval(view, 'extent', { label: 'Extent', min: 0, max: 10 });
    range.lower.valueAsNumber = 9;
    const input = new Event('input', { bubbles: true });
    range.lower.dispatchEvent(input);
    expect(view.value.extent).toEqual([8, 8]);
    view.restore(new URLSearchParams('extent=1,7'));
    expect(range.lower.valueAsNumber).toBe(1);
    expect(range.upper.valueAsNumber).toBe(7);
  });

  it('labels icon actions and removes callbacks when a group is disposed', () => {
    const click = vi.fn();
    const group = buttonGroup({ label: 'Map', buttons: [{ label: 'Reset view', icon: 'home', onClick: click }] });
    const [reset] = group.buttons;
    expect(reset.element.getAttribute('aria-label')).toBe('Reset view');
    reset.element.dispatchEvent(new Event('click'));
    group.dispose();
    reset.element.dispatchEvent(new Event('click'));
    expect(click).toHaveBeenCalledTimes(1);
  });
});
