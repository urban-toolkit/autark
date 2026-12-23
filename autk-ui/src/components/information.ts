import { node, type LayoutChild } from '../layout/composition';

export interface KpiTile {
  label: string;
  value: string;
  tone?: 'gain' | 'loss';
}

/** A single metric, usable inside or outside a KPI grid. */
export function stat(tile: KpiTile) {
  const element = document.createElement('div');
  element.className = 'autk-kpi-tile';
  if (tile.tone) element.setAttribute('data-tone', tile.tone);
  const label = document.createElement('span');
  label.className = 'autk-kpi-label';
  label.textContent = tile.label;
  const value = document.createElement('strong');
  value.className = 'autk-kpi-value';
  value.textContent = tile.value;
  element.append(label, value);
  return { element, label, value };
}

type Metric = KpiTile | ReturnType<typeof stat>;

export function kpiGrid(tiles: readonly Metric[] = [], options: { size?: 'compact' } = {}) {
  const element = document.createElement('div');
  element.className = 'autk-kpi-grid';
  if (options.size) element.dataset.size = options.size;
  function render(items: readonly Metric[]) {
    element.replaceChildren();
    element.hidden = items.length === 0;
    for (const tile of items) element.append('element' in tile ? tile.element : stat(tile).element);
  }
  render(tiles);
  return { element, render, clear: () => render([]), dispose: () => element.remove() };
}

type Content = string | number | LayoutChild;
function content(item: Content) {
  return typeof item === 'object' ? node(item) : String(item);
}

/** A description list for labeled values. */
export function keyValue(items: readonly { label: string; value: Content }[]) {
  const element = document.createElement('dl');
  element.className = 'autk-key-value';
  for (const item of items) {
    const label = document.createElement('dt');
    const value = document.createElement('dd');
    label.textContent = item.label;
    value.append(content(item.value));
    element.append(label, value);
  }
  return { element };
}

/** Wrap existing content in native list items without cloning it. */
export function list(items: readonly Content[], options: { ordered?: boolean; label?: string } = {}) {
  const element = document.createElement(options.ordered ? 'ol' : 'ul');
  element.className = 'autk-action-list';
  if (options.label) element.setAttribute('aria-label', options.label);
  for (const entry of items) {
    const item = document.createElement('li');
    item.append(content(entry));
    element.append(item);
  }
  return { element };
}

/** Present a small table of values. The caller supplies the row order and formatting. */
export function table(options: { caption: string; columns: readonly string[]; rows: readonly (readonly Content[])[] }) {
  if (!options.columns.length || options.rows.some((row) => row.length !== options.columns.length)) {
    throw new RangeError('Expected one cell per column');
  }
  const element = document.createElement('div');
  element.className = 'autk-table-theme autk-table-scroll';
  const table = document.createElement('table');
  table.createCaption().textContent = options.caption;
  const header = table.createTHead().insertRow();
  for (const column of options.columns) {
    const cell = document.createElement('th');
    cell.scope = 'col';
    cell.textContent = column;
    header.append(cell);
  }
  const body = table.createTBody();
  for (const values of options.rows) {
    const row = body.insertRow();
    for (const value of values) row.insertCell().append(content(value));
  }
  element.append(table);
  return { element, table, body };
}
