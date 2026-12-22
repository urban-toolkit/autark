import { afterEach, expect, it } from 'vitest';
import { choices, decimal } from '@urban-toolkit/autk-ui';
import { bindDrawer, bindRange, controlRow, field, row, section, split, stack, toolbar } from '@urban-toolkit/autk-ui/dom';
import '@urban-toolkit/autk-ui/styles.css';

afterEach(() => document.body.replaceChildren());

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
  const settle = () => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
  await settle();
  expect(action.offsetHeight).toBe(38);
  expect(input.labels?.[0].textContent).toBe('Name');
  name.setError('Missing value');
  expect(input.getAttribute('aria-invalid')).toBe('true');
  name.setError('');
  expect(input.getAttribute('aria-invalid')).toBe('false');
  expect(panel.element.getBoundingClientRect().left).toBeGreaterThan(map.getBoundingClientRect().left);
  input.focus();
  host.style.width = '390px';
  await settle();
  expect(panel.element.getBoundingClientRect().top).toBeGreaterThanOrEqual(map.getBoundingClientRect().bottom);
  expect(document.activeElement).toBe(input);
  expect(host.contains(map)).toBe(true);
  layout.dispose();
});

it('restores the accepted range value even when the application rejects an edit without a change event', () => {
  const state = choices({ weight: decimal({ min: 0, max: 1, fallback: 0.4 }) }, {
    edit: patch => ({ weight: Math.min(patch.weight ?? 0, 0.4) }),
  });
  const input = document.createElement('input');
  const readout = document.createElement('output');
  const line = controlRow({ leading: document.createElement('label'), content: input, value: readout });
  document.body.append(line.element);
  const off = bindRange(state, 'weight', {
    input, readout, label: 'Weight', min: 0, max: 1, step: 0.01, format: value => value.toFixed(2),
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
  const escape = () => closeButton.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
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
