/** Optional DOM adapters. Map owns state and commands, the application owns mounting and disposal. */
import type { MapControls, SelectionTool } from '@urban-toolkit/autk-map';
import { button, iconButton, row, stack, toolbar } from '@urban-toolkit/autk-ui/dom';

function view(
  element: HTMLElement,
  model: { subscribe(fn: () => void): () => void },
  paint: () => void,
  release?: () => void,
) {
  paint();
  const off = model.subscribe(paint);
  return {
    element,
    dispose() {
      off();
      release?.();
      element.remove();
    },
  };
}

/** Live visibility, thematic scale and interaction controls in map drawing order. */
export function layerPanel(model: MapControls['layers']) {
  const { element } = stack([]);
  element.setAttribute('role', 'group');
  element.setAttribute('aria-label', 'Map layers');
  function makeRow(id: string) {
    const visibility = button({
      label: id,
      onClick: () => {
        const item = model.getState().find((item) => item.id === id);
        if (item) model.setVisible(id, !item.visible);
      },
    });
    visibility.element.classList.add('autk-layer-name');
    const legend = button({ label: 'Legend', onClick: () => model.toggleLegend(id) });
    legend.element.setAttribute('aria-label', 'Show legend for ' + id);
    const interaction = document.createElement('select');
    interaction.className = 'autk-select';
    interaction.setAttribute('aria-label', 'Interaction for ' + id);
    for (const label of ['None', 'Hover', 'Click', 'Hover + click']) interaction.add(new Option(label));
    interaction.onchange = () =>
      model.setInteraction(id, !!(interaction.selectedIndex & 1), !!(interaction.selectedIndex & 2));
    const group = row([visibility, legend, interaction]);
    return {
      element: group.element,
      update(item: ReturnType<typeof model.getState>[number]) {
        visibility.element.setAttribute('aria-pressed', String(item.visible));
        legend.element.hidden = !item.canColor;
        legend.element.setAttribute('aria-pressed', String(item.selected));
        interaction.hidden = !item.canInteract;
        interaction.selectedIndex = Number(item.hover) + 2 * Number(item.click);
      },
      dispose() {
        group.dispose();
        visibility.dispose();
        legend.dispose();
        interaction.onchange = null;
        group.element.remove();
      },
    };
  }
  const rows = new Map<string, ReturnType<typeof makeRow>>();
  return view(
    element,
    model,
    () => {
      const items = model.getState();
      const ids = new Set(items.map((item) => item.id));
      for (const [id, group] of rows)
        if (!ids.has(id)) {
          group.dispose();
          rows.delete(id);
        }
      items.forEach((item, index) => {
        const group = rows.get(item.id) ?? makeRow(item.id);
        rows.set(item.id, group);
        group.update(item);
        const next = element.children.item(index);
        if (next === group.element) return;
        // Moving an existing row with insertBefore blurs its active control.
        if (group.element.parentElement === element && element.moveBefore) {
          element.moveBefore(group.element, next);
        } else {
          const doc = element.ownerDocument;
          const active = doc.activeElement;
          element.insertBefore(group.element, next);
          if (active instanceof HTMLElement && group.element.contains(active) && doc.activeElement === doc.body)
            active.focus({ preventScroll: true });
        }
      });
    },
    () => rows.forEach((group) => group.dispose()),
  );
}

/** The same sampled colors and tick positions as the standalone map legend. */
export function legendPanel(model: MapControls['legend']) {
  const element = document.createElement('div');
  element.className = 'autk-color-key';
  return view(element, model, () => {
    const key = model.getState();
    element.replaceChildren();
    element.hidden = !key;
    if (!key) return;
    const title = document.createElement('strong');
    title.textContent = key.title;
    element.append(title);
    const colors = key.colors.map((c) => `rgb(${c.r},${c.g},${c.b})`);
    if (key.categorical) {
      const entries = colors.map((color, i) => {
        const item = document.createElement('span');
        const swatch = document.createElement('i');
        swatch.style.backgroundColor = color;
        item.append(swatch, key.labels[i] ?? '');
        return item;
      });
      element.append(row(entries).element);
    } else if (colors.length) {
      const ramp = document.createElement('div');
      ramp.className = 'autk-color-ramp';
      ramp.style.background = 'linear-gradient(to right,' + colors.join(',') + ')';
      const ticks = document.createElement('div');
      ticks.className = 'autk-color-ticks';
      for (const tick of key.ticks) {
        const label = document.createElement('span');
        label.textContent = tick.label;
        label.style.left = tick.pos * 100 + '%';
        label.dataset.anchor = tick.anchor;
        ticks.append(label);
      }
      element.append(ramp, ticks);
    }
  });
}

/** Drawing commands are independent of native toolbar visibility. */
export function selectionToolbar(
  model: MapControls['selection'],
  options: { flow?: boolean; vertical?: boolean } = {},
) {
  const tools: [SelectionTool | 'undo', string, string][] = [
    ['arrow', 'Draw flow arrow', '↗'],
    ['polygon', 'Draw polygon region', '⬟'],
    ['rectangle', 'Draw rectangle region', '■'],
    ['move', 'Move regions', '✥'],
    ['undo', 'Undo last selection edit', '↶'],
    ['delete', 'Delete region or flow', '×'],
  ];
  const actions = tools
    .filter(([tool]) => tool !== 'arrow' || options.flow !== false)
    .map(([tool, label, icon]) => {
      const control = iconButton({
        label,
        title: label,
        icon,
        onClick: () => {
          if (tool === 'undo') model.undo();
          else model.toggle(tool);
        },
      });
      control.element.setAttribute(tool === 'undo' ? 'data-selection-action' : 'data-selection-tool', tool);
      return { ...control, tool };
    });
  const bar = toolbar({ label: 'Selection tools', items: actions });
  if (options.vertical) bar.element.classList.add('autk-toolbar-vertical');
  return view(
    bar.element,
    model,
    () => {
      const state = model.getState();
      if (state.status) bar.element.dataset.selectionStatus = state.status;
      else delete bar.element.dataset.selectionStatus;
      for (const { tool, element } of actions) {
        element.disabled =
          tool === 'move' ? !state.hasRegions : (tool === 'delete' || tool === 'undo') && !state.hasItems;
        if (tool !== 'undo') element.setAttribute('aria-pressed', String(tool === state.tool));
      }
    },
    () => {
      bar.dispose();
      actions.forEach((action) => action.dispose());
    },
  );
}
