import { expect, it, onTestFinished } from 'vitest';
import { bindDrawer, bindWorkspace, type WorkspaceOptions } from '../../../../src/dom';
import '../../../../src/styles.css';

function workspace() {
  const host = document.createElement('main');
  host.style.cssText = 'width:1100px;height:700px';
  const field = document.createElement('input');
  const map = document.createElement('canvas');
  host.append(field, map);
  document.body.append(host);
  onTestFinished(() => host.remove());
  const options: WorkspaceOptions = {
    panels: {
      map: { content: map, desktop: 'background', movable: false },
      filter: { content: field, desktop: 'right', movable: { desktop: ['left'] } },
    },
    desktop: {
      right: { collapsible: true, resizable: true, width: 300 },
      left: { collapsible: true, resizable: true, width: 260 },
    },
  };
  const layout = bindWorkspace(host, options);
  onTestFinished(() => layout.dispose());
  return { layout, host, field, map };
}

it('centers a standalone resize grip in the gap on both axes without covering the content', () => {
  const host = document.createElement('main');
  host.style.cssText = 'width:1100px;height:640px';
  document.body.append(host);
  onTestFinished(() => host.remove());
  const map = document.createElement('div');
  const layout = bindWorkspace(host, {
    panels: {
      map: { content: map, desktop: 'background' },
      chart: { content: document.createElement('div'), desktop: 'bottom', movable: { desktop: ['right', 'bottom'] } },
    },
    desktop: { right: { resizable: true }, bottom: { resizable: true } },
  });
  onTestFinished(() => layout.dispose());
  for (const side of ['bottom', 'right'] as const) {
    layout.move('chart', side);
    const handle = host.querySelector<HTMLElement>('[role="separator"]')!;
    const grip = getComputedStyle(handle, '::before');
    const vertical = side === 'right';
    expect([grip.width, grip.height]).toEqual(vertical ? ['4px', '40px'] : ['40px', '4px']);
    expect(getComputedStyle(handle.parentElement!).boxShadow).toBe('none');
    const pane = host.querySelector('[data-workspace-region="' + side + '"]')!.getBoundingClientRect();
    const box = handle.getBoundingClientRect();
    const start = vertical ? 'left' : 'top';
    const end = vertical ? 'right' : 'bottom';
    const gap = box[start] - map.getBoundingClientRect()[end];
    expect(gap).toBeGreaterThanOrEqual(0);
    expect(gap).toBeCloseTo(pane[start] - box[end], 0);
    expect(box[vertical ? 'width' : 'height']).toBeGreaterThanOrEqual(24);
  }
});

it('keeps the same panel controller after relocation and returns original nodes on disposal', () => {
  const { layout, field, host, map } = workspace();
  expect(() => layout.controller('unknown')).toThrow(RangeError);
  const control = layout.controller('filter');
  field.value = 'Midtown';
  field.focus();
  layout.move('filter', 'left');
  expect(document.activeElement).toBe(field);
  expect(layout.getState().desktop.panels.filter).toBe('left');
  control.setSize(340);
  expect(control.getSize()).toBe(340);
  control.collapse();
  expect(control.isCollapsed()).toBe(true);
  control.expand();
  expect(control.isCollapsed()).toBe(false);
  control.toggle();
  expect(control.isCollapsed()).toBe(true);
  layout.expand('left');
  control.restoreSize(290);
  expect(control.getSize()).toBe(290);
  layout.collapse('left');
  expect(control.isCollapsed()).toBe(true);
  layout.dispose();
  expect([...host.children]).toEqual([field, map]);
  expect(field.value).toBe('Midtown');
  expect(host.classList.contains('autk-workspace')).toBe(false);
});

it('rejects invalid moves and saved sizes atomically, including the inactive mobile mode', () => {
  const { layout, field } = workspace();
  const original = layout.getState();
  expect(() => layout.move('map', 'left')).toThrow(RangeError);
  expect(() => layout.move('missing', 'left')).toThrow(RangeError);
  for (const region of [{ size: -1 }, { snap: 0.4 }, { size: 200, snap: 0.75 }]) {
    const state = layout.getState();
    state.desktop.panels.filter = 'left';
    state.mobile.regions.inspector = { collapsed: false, ...region };
    expect(() => layout.restore(state)).toThrow(RangeError);
    expect(layout.getState()).toEqual(original);
    expect(field.isConnected).toBe(true);
  }
  const state = layout.getState();
  state.desktop.regions.background = { collapsed: true };
  expect(() => layout.restore(state)).toThrow(RangeError);
  expect(layout.getState()).toEqual(original);
});

it('restores application-owned drawer constraints and removes handles on disposal', () => {
  const element = document.createElement('aside');
  const closeButton = document.createElement('button');
  element.append(closeButton);
  element.style.maxHeight = '420px';
  element.style.setProperty('--autk-drawer-width', '340px');
  element.dataset.fitContent = 'original';
  document.body.append(element);
  onTestFinished(() => element.remove());
  const drawer = bindDrawer({ element, closeButton, open: true, resizable: true });
  drawer.restoreSize({ width: 400, height: 300 });
  expect(element.style.getPropertyValue('--autk-drawer-max')).toBe('420px');
  expect(element.querySelectorAll('[role=separator]')).toHaveLength(2);
  drawer.dispose();
  expect(element.dataset.fitContent).toBe('original');
  expect(element.style.maxHeight).toBe('420px');
  expect(element.style.getPropertyValue('--autk-drawer-width')).toBe('340px');
  expect(element.querySelector('[role=separator]')).toBeNull();
  expect(element.firstElementChild).toBe(closeButton);
});
