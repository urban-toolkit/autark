import { afterEach, expect, it, vi } from 'vitest';
import { choice, choices, decimal } from '../../../../src/index';
import {
  bindDrawer,
  bindRange,
  controlRow,
  field,
  floatingLayout,
  navStack,
  panel,
  rangeSlider,
  row,
  section,
  segmented,
  select,
  split,
  stack,
  toolbar,
} from '../../../../src/dom';
import '../../../../src/styles.css';

afterEach(() => document.body.replaceChildren());

it('gives the centered toolbar the full row when both top corners are empty', () => {
  const layout = floatingLayout({ avoidOverlap: true });
  layout.element.style.cssText = 'width:1000px;height:400px';
  const item = document.createElement('div');
  item.style.width = '640px';
  layout.slots.topCenter.append(item);
  document.body.append(layout.element);
  expect(item.offsetWidth).toBe(640);
  for (const slot of [layout.slots.topLeft, layout.slots.topRight]) {
    slot.append(document.createElement('button'));
    expect(item.offsetWidth).toBeLessThan(500);
    slot.replaceChildren();
    expect(item.offsetWidth).toBe(640);
  }
  layout.dispose();
});

it('aligns panel headers and footers with or without controls and keeps the body scrollable', () => {
  const button = document.createElement('button');
  button.className = 'autk-btn';
  button.textContent = 'Clear';
  const readout = document.createElement('output');
  readout.textContent = 'All hours';
  const chart = panel({ title: 'Trips', toolbar: button, footer: readout, maxHeight: 220 });
  const map = panel({ title: 'Zones', footer: 'Pan to explore' });
  chart.element.style.width = '260px';
  chart.body.textContent = 'Trip '.repeat(500);
  document.body.append(chart.element, map.element);
  const bars = [chart.header!, chart.footer!, map.header!, map.footer!];
  const title = getComputedStyle(chart.header!.querySelector('h2')!);
  for (const bar of bars) {
    const style = getComputedStyle(bar);
    expect(bar.offsetHeight).toBe(button.offsetHeight + 2 * parseFloat(style.paddingTop) + 1);
    expect(style.paddingTop).toBe(style.paddingBottom);
    expect(style.paddingLeft).toBe(getComputedStyle(chart.body).paddingLeft);
    expect(style.font).toBe(title.font);
  }
  expect(chart.footer!.firstChild).toBe(readout);
  expect(map.footer!.textContent).toBe('Pan to explore');
  expect(chart.body.scrollHeight).toBeGreaterThan(chart.body.clientHeight);
  readout.textContent = 'Neighborhood'.repeat(5);
  expect(chart.footer!.offsetHeight).toBeGreaterThan(chart.header!.offsetHeight);
  expect(chart.footer!.scrollWidth).toBe(chart.footer!.clientWidth);
  expect(chart.footer!.getBoundingClientRect().bottom).toBe(chart.element.getBoundingClientRect().bottom - 1);
  chart.footer!.replaceChildren();
  expect(chart.footer!.offsetHeight).toBe(0);
  expect(panel().footer).toBeNull();
  chart.dispose();
  map.dispose();
});

it('composes existing elements, honors local tokens and stacks by container width without replacing children', async () => {
  const input = document.createElement('input');
  const name = field({ label: 'Name', input, help: 'Choose a label' });
  const action = document.createElement('button');
  action.className = 'autk-btn';
  action.textContent = 'Save';
  const tools = toolbar({ label: 'Actions', items: [action] });
  const panel = section({ title: 'Data', content: stack([name, tools]) });
  const map = document.createElement('canvas');
  const layout = split({ children: [row([map]), panel], ratio: [3, 2], collapseBelow: 600 });
  const host = layout.element;
  host.style.width = '800px';
  host.style.setProperty('--autk-control-md', '38px');
  document.body.append(host);
  expect(action.offsetHeight).toBe(38);
  expect(input.labels?.[0].textContent).toBe('Name');
  name.setError('Missing value');
  expect(input.getAttribute('aria-invalid')).toBe('true');
  name.setError('');
  expect(input.getAttribute('aria-invalid')).toBe('false');
  expect(panel.element.getBoundingClientRect().left).toBeGreaterThan(map.getBoundingClientRect().left);
  input.focus();
  host.style.width = '390px';
  await expect.poll(() => panel.element.getBoundingClientRect().top >= map.getBoundingClientRect().bottom).toBe(true);
  expect(document.activeElement).toBe(input);
  expect(host.contains(map)).toBe(true);
  layout.dispose();
});

it('keeps a full native slider and edge clearance in plain and segmented toolbars', () => {
  const state = choices({
    mode: choice(['Blue', 'Red'], 'Blue'),
    opacity: decimal({ min: 0, max: 1, fallback: 0.5 }),
  });
  const palette = segmented(state, 'mode', { label: 'Palette', text: value => value });
  const slider = rangeSlider(state, 'opacity', { label: 'Image opacity', min: 0, max: 1, step: 0.01 });
  const tools = toolbar({ label: 'Layers', items: [slider] });
  document.body.append(tools.element);
  function checkClearance() {
    const bar = tools.element.getBoundingClientRect();
    const input = slider.input.getBoundingClientRect();
    expect(input.height).toBeGreaterThanOrEqual(16);
    expect(bar.bottom - input.bottom).toBeGreaterThanOrEqual(4);
    expect(bar.right - input.right).toBeGreaterThanOrEqual(8);
  }
  checkClearance();
  tools.element.prepend(palette.element);
  checkClearance();
  tools.element.style.width = '200px';
  expect(slider.input.getBoundingClientRect().top).toBeGreaterThan(palette.element.getBoundingClientRect().bottom);
  checkClearance();
  tools.dispose();
  palette.dispose();
  slider.dispose();
});

it('sizes the toolbar from the widest options and formatted range bounds at each available width', async () => {
  const view = choices({
    band: choice(['red', 'ir', 'blue'], 'red'),
    opacity: decimal({ min: 0, max: 1, fallback: 0.5 }),
  });
  const band = select(view, 'band', { label: 'Band', text: key => key === 'ir' ? 'Near infrared' : key });
  const opacity = rangeSlider(view, 'opacity', {
    label: 'Layer opacity', min: 0, max: 1, step: 0.01, format: value => Math.round(100 * value) + '%',
  });
  const tools = toolbar({ label: 'Layers', items: [band, opacity] });
  const host = document.body.appendChild(document.createElement('div'));
  host.append(tools.element);
  await document.fonts.ready;
  const sizes = () => [band.element, opacity.readout, opacity.input, tools.element].map(element => {
    const { x, y, width, height } = element.getBoundingClientRect();
    return [x, y, width, height];
  });
  band.element.focus();
  for (const width of [600, 180]) {
    host.style.width = width + 'px';
    const initial = sizes();
    for (const value of [0, 1, 0.09, 0.85]) {
      view.update({ band: value === 1 ? 'ir' : 'blue', opacity: value });
      expect(sizes()).toEqual(initial);
      expect(band.element.scrollWidth).toBeLessThanOrEqual(band.element.clientWidth + 1);
      expect(opacity.readout.textContent).toBe(Math.round(100 * value) + '%');
      expect(document.activeElement).toBe(band.element);
    }
  }
  tools.dispose();
  band.dispose();
  opacity.dispose();
});

it('restores the accepted range value even when the application rejects an edit without a change event', () => {
  const state = choices(
    { weight: decimal({ min: 0, max: 1, fallback: 0.4 }) },
    {
      edit: (patch) => ({ weight: Math.min(patch.weight ?? 0, 0.4) }),
    },
  );
  const input = document.createElement('input');
  const readout = document.createElement('output');
  const line = controlRow({ leading: document.createElement('label'), content: input, value: readout });
  document.body.append(line.element);
  const off = bindRange(state, 'weight', {
    input,
    readout,
    label: 'Weight',
    min: 0,
    max: 1,
    step: 0.01,
    format: (value) => value.toFixed(2),
  });
  input.value = '0.9';
  input.dispatchEvent(new Event('input'));
  expect(input.value).toBe('0.4');
  expect(readout.textContent).toBe('0.40');
  state.set('weight', 0.2);
  expect(readout.textContent).toBe('0.20');
  off();
  input.value = '0.3';
  input.dispatchEvent(new Event('input'));
  expect(state.value.weight).toBe(0.2);
});

it('returns drawer focus to its trigger, respects tool Escape priority and detaches event handlers', () => {
  const trigger = document.createElement('button');
  const closeButton = document.createElement('button');
  const element = document.createElement('aside');
  element.append(closeButton);
  document.body.append(trigger, element);
  let drawing = true;
  const binding = bindDrawer({ element, closeButton, trigger, escape: () => !drawing });
  expect(element.inert).toBe(true);
  expect(trigger.getAttribute('aria-controls')).toBe(element.id);
  trigger.click();
  expect(trigger.getAttribute('aria-expanded')).toBe('true');
  closeButton.focus();
  const escape = () =>
    closeButton.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
  expect(escape()).toBe(true);
  expect(binding.isOpen()).toBe(true);
  drawing = false;
  expect(escape()).toBe(false);
  expect(trigger.getAttribute('aria-expanded')).toBe('false');
  expect(document.activeElement).toBe(trigger);
  expect(element.inert).toBe(true);
  binding.dispose();
  trigger.click();
  expect(binding.isOpen()).toBe(false);
});

it('rejects duplicate views and returns focus before notifying the caller on back', () => {
  const trigger = document.createElement('button');
  const navigation = navStack({ title: 'Districts', content: trigger });
  document.body.append(navigation.element);
  trigger.focus();
  const onBack = vi.fn(() => document.activeElement);
  const detail = { title: 'Details', content: document.createElement('section'), onBack };
  navigation.push(detail);
  expect(() => navigation.push(detail)).toThrow(/already in the navigation stack/);
  expect(navigation.depth()).toBe(2);
  navigation.back();
  expect(onBack).toHaveReturnedWith(trigger);
  navigation.back();
  expect(onBack).toHaveBeenCalledTimes(1);
  expect(navigation.depth()).toBe(1);
  navigation.dispose();
});
