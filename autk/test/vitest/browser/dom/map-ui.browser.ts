import { expect, it, onTestFinished, vi } from 'vitest';
import type { MapControls } from '@urban-toolkit/autk-map';
import { layerPanel, legendPanel, selectionToolbar } from '../../../../src/map-ui';

type State<K extends keyof MapControls> = ReturnType<MapControls[K]['getState']>;

// The adapter sends commands. Only a subsequent model notification changes the view.
function source<T>(initial: T) {
  let state = initial;
  const listeners = new Set<() => void>();
  return {
    getState: () => state,
    subscribe(fn: () => void) {
      listeners.add(fn);
      return () => {
        listeners.delete(fn);
      };
    },
    publish(next: T) {
      state = next;
      listeners.forEach((fn) => fn());
    },
    subscribers: () => listeners.size,
  };
}

function mount(view: { element: HTMLElement; dispose(): void }) {
  document.body.append(view.element);
  onTestFinished(() => view.dispose());
  return view.element;
}

const stops = {
  id: 'Stops',
  visible: true,
  canColor: true,
  canInteract: true,
  selected: false,
  hover: false,
  click: false,
};
const roads = { ...stops, id: 'Roads', visible: false, canColor: false, canInteract: false };

function layers() {
  return {
    ...source<State<'layers'>>([stops, roads]),
    setInteraction: vi.fn(),
    setVisible: vi.fn(),
    setOrder: vi.fn(),
    toggleLegend: vi.fn(),
  };
}

it('reflects capabilities and translates all four interaction choices to independent flags', () => {
  const model = layers();
  const panel = mount(layerPanel(model));
  expect(panel.getAttribute('aria-label')).toBe('Map layers');
  const [visibility, legend] = panel.children[0].querySelectorAll('button');
  const [picker, disabled] = panel.querySelectorAll('select');
  expect(disabled.hidden).toBe(true);
  expect(panel.querySelector<HTMLButtonElement>('[aria-label="Show legend for Roads"]')!.hidden).toBe(true);
  visibility.click();
  legend.click();
  expect(model.setVisible).toHaveBeenCalledWith('Stops', false);
  expect(model.toggleLegend).toHaveBeenCalledWith('Stops');
  expect(visibility.getAttribute('aria-pressed')).toBe('true');
  for (const label of ['None', 'Hover', 'Click', 'Hover + click']) {
    picker.value = label;
    picker.dispatchEvent(new Event('change'));
  }
  expect(model.setInteraction.mock.calls).toEqual([
    ['Stops', false, false],
    ['Stops', true, false],
    ['Stops', false, true],
    ['Stops', true, true],
  ]);
  model.publish([{ ...stops, visible: false, selected: true, click: true }, roads]);
  expect(picker.value).toBe('Click');
  expect(visibility.getAttribute('aria-pressed')).toBe('false');
  expect(legend.getAttribute('aria-pressed')).toBe('true');
  expect(model.setInteraction).toHaveBeenCalledTimes(4);
});

it.each(['native', 'fallback'])('keeps focus when reordering layers (%s move)', (strategy) => {
  const model = layers();
  const panel = mount(layerPanel(model));
  if (strategy === 'fallback') Object.defineProperty(panel, 'moveBefore', { value: undefined });
  const row = panel.children[1];
  model.publish([stops, { ...roads, canInteract: true }]);
  const picker = row.querySelector('select')!;
  picker.focus();
  expect(document.activeElement).toBe(picker);
  model.publish([{ ...roads, canInteract: true, hover: true }, stops]);
  expect(panel.children[0]).toBe(row);
  expect(picker.value).toBe('Hover');
  expect(document.activeElement).toBe(picker);
});

it('detaches commands on layer removal and releases the remaining subscription on disposal', () => {
  const model = layers();
  // A subscriber registered before the panel can still see the previous row.
  const unsubscribe = model.subscribe(() => removed.click());
  const view = layerPanel(model);
  const panel = mount(view);
  const [removed, retained] = panel.querySelectorAll<HTMLButtonElement>('.autk-layer-name');
  const picker = panel.querySelector('select')!;
  model.publish([roads]);
  unsubscribe();
  expect(model.setVisible).not.toHaveBeenCalled();
  expect(removed.isConnected).toBe(false);
  removed.click();
  picker.dispatchEvent(new Event('change'));
  expect(model.setInteraction).not.toHaveBeenCalled();
  view.dispose();
  retained.click();
  expect(model.setVisible).not.toHaveBeenCalled();
  expect(model.subscribers()).toBe(0);
  expect(panel.isConnected).toBe(false);
});

it('replaces a sampled ramp with categorical swatches and clears stale labels on dismissal', () => {
  const model = { ...source<State<'legend'>>(null), select: vi.fn() };
  const view = legendPanel(model);
  const panel = mount(view);
  expect(panel.hidden).toBe(true);
  const colors = [
    { r: 5, g: 10, b: 15, alpha: 1 },
    { r: 210, g: 220, b: 230, alpha: 1 },
  ];
  model.publish({
    title: 'Change',
    categorical: false,
    colors,
    labels: [],
    ticks: [
      { label: '-1', pos: 0, anchor: 'start' },
      { label: '0', pos: 0.25, anchor: 'middle' },
      { label: '3', pos: 1, anchor: 'end' },
    ],
  });
  expect(panel.hidden).toBe(false);
  expect(panel.querySelector('strong')!.textContent).toBe('Change');
  expect(panel.querySelector<HTMLElement>('.autk-color-ramp')!.style.backgroundImage).toMatch(
    /rgb\(5, 10, 15\).*rgb\(210, 220, 230\)/,
  );
  const ticks = panel.querySelectorAll<HTMLElement>('.autk-color-ticks span');
  expect([...ticks].map((t) => [t.textContent, t.style.left, t.dataset.anchor])).toEqual([
    ['-1', '0%', 'start'],
    ['0', '25%', 'middle'],
    ['3', '100%', 'end'],
  ]);
  model.publish({ title: 'Pending', categorical: false, colors: [], labels: [], ticks: [] });
  expect(panel.textContent).toBe('Pending');
  expect(panel.querySelector('.autk-color-ramp, .autk-color-ticks')).toBeNull();
  model.publish({ title: 'Type', categorical: true, colors, labels: ['<b>Park</b>'], ticks: [] });
  expect(panel.querySelector('.autk-color-ramp, .autk-color-ticks, b')).toBeNull();
  const swatches = panel.querySelectorAll('i');
  expect([...swatches].map((s) => [s.style.backgroundColor, s.parentElement!.textContent])).toEqual([
    ['rgb(5, 10, 15)', '<b>Park</b>'],
    ['rgb(210, 220, 230)', ''],
  ]);
  model.publish(null);
  expect(panel.hidden).toBe(true);
  expect(panel.childElementCount).toBe(0);
  view.dispose();
  expect(model.subscribers()).toBe(0);
});

it('distinguishes flows from movable regions and clears stale tool and status state', () => {
  const empty: State<'selection'> = { tool: 'none', status: null, hasItems: false, hasRegions: false };
  const model = { ...source(empty), toggle: vi.fn(), undo: vi.fn() };
  const view = selectionToolbar(model, { vertical: true });
  const tools = mount(view);
  expect(tools.classList.contains('autk-toolbar-vertical')).toBe(true);
  const tool = (name: string) => tools.querySelector<HTMLButtonElement>(`[data-selection-tool="${name}"]`)!;
  const undo = tools.querySelector<HTMLButtonElement>('[data-selection-action="undo"]')!;
  const move = tool('move');
  const remove = tool('delete');
  expect([undo.disabled, move.disabled, remove.disabled]).toEqual([true, true, true]);
  tool('arrow').click();
  expect(model.toggle).toHaveBeenCalledWith('arrow');
  model.publish({ ...empty, hasItems: true, tool: 'arrow', status: 'Drawing' });
  expect(tools.dataset.selectionStatus).toBe('Drawing');
  expect(tool('arrow').getAttribute('aria-pressed')).toBe('true');
  expect([undo.disabled, move.disabled, remove.disabled]).toEqual([false, true, false]);
  undo.click();
  expect(model.undo).toHaveBeenCalledOnce();
  model.publish({ ...empty, hasItems: true, hasRegions: true });
  expect(move.disabled).toBe(false);
  expect(tools.dataset.selectionStatus).toBeUndefined();
  expect(tool('arrow').getAttribute('aria-pressed')).toBe('false');
  const second = mount(selectionToolbar(model, { flow: false }));
  expect(second.querySelector('[data-selection-tool="arrow"]')).toBeNull();
  expect(model.subscribers()).toBe(2);
  view.dispose();
  move.click();
  expect(model.toggle).toHaveBeenCalledOnce();
  expect(model.subscribers()).toBe(1);
});
