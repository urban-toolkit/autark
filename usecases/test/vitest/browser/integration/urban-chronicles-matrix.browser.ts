import { ensureAutkIds, reserveAutkIds } from '@urban-toolkit/autk-core';
import { AutkPlot, PlotEvent } from '@urban-toolkit/autk-plot';
import { restoreHistogramBrush } from '../../../../src/chronicles/lot-filter-plots';
import { expect, it, vi } from 'vitest';
import { historyColorScale, missingColor } from '../../../../src/chronicles/color';
import { renderMatrix } from '../../../../src/chronicles/matrix';

it('links SVG cells to the selected location and distinguishes years in plot events', () => {
  const viewport = document.createElement('div');
  viewport.style.cssText = 'width: 540px; height: 360px';
  const host = document.createElement('div');
  viewport.append(host);
  document.body.append(viewport);

  const select = vi.fn();
  const hover = vi.fn();
  const colorScale = historyColorScale(true, [10, 20, 30]);
  const matrix = renderMatrix(
    host,
    [
      { id: 'a', label: 'Block 1', history: [], open: vi.fn() },
      { id: 'b', label: 'Block 2', history: [], open: vi.fn() },
    ],
    {
      heading: 'Block',
      viewport,
      controls: host,
      note: document.createElement('div'),
      additionalResizeTarget: host,
      years: [2020, 2021],
      year: 2021,
      selected: null,
      sortYear: null,
      ascending: true,
      value: (row, year) => (row.id === 'a' && year === 2020 ? null : 30),
      baseline: () => null,
      format: String,
      colorMap: colorScale.config,
      toggleSeries: vi.fn(),
      hover,
      select,
      selectYear: vi.fn(),
      sort: vi.fn(),
    },
  );

  try {
    const cell = (year: number) =>
      host.querySelector<SVGRectElement>(`svg rect.autkMark[data-matrix-key="cell:a:${year}"]`)!;
    expect(host.querySelectorAll('svg rect.autkMark')).toHaveLength(4);
    expect(cell(2020).getAttribute('fill')).toBe(missingColor);
    const fill = getComputedStyle(cell(2021)).fill;
    expect(fill).toBe(colorScale.color(30));

    matrix.setSelection('a');
    const outline = host.querySelectorAll<SVGRectElement>('svg .autkPartial');
    expect(outline).toHaveLength(1);
    expect(outline[0].dataset.matrixKey).toBe('cell:a:2021');
    expect(outline[0].hasAttribute('tabindex')).toBe(false);
    expect(getComputedStyle(cell(2021)).fill).toBe(fill);

    matrix.setHover('b');
    const row = host.querySelector('[data-row="b"]')!;
    expect(row.hasAttribute('data-hovered')).toBe(true);
    expect(host.querySelector<SVGRectElement>('svg .autkHoverPart')?.dataset.matrixKey).toBe('cell:b:2021');
    matrix.setHover(null);
    expect(row.hasAttribute('data-hovered')).toBe(false);

    const name = row.querySelector('button[data-matrix-key="row:b"]')!;
    name.dispatchEvent(new PointerEvent('pointerenter'));
    expect(hover).toHaveBeenLastCalledWith('b');
    expect(row.hasAttribute('data-hovered')).toBe(true);
    expect(host.querySelector<SVGRectElement>('svg .autkHoverPart')?.dataset.matrixKey).toBe('cell:b:2021');
    name.dispatchEvent(new PointerEvent('pointerleave'));
    expect(hover).toHaveBeenLastCalledWith(null);
    expect(row.hasAttribute('data-hovered')).toBe(false);

    cell(2020).dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(select).toHaveBeenLastCalledWith('a', 2020);
    cell(2021).focus();
    expect(hover).toHaveBeenLastCalledWith('a', 2021);
    cell(2021).dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    expect(select).toHaveBeenLastCalledWith('a', 2021);
  } finally {
    matrix.dispose();
    viewport.remove();
  }
});

it('keeps the selected location and year across sorting, paging and reopening', () => {
  reserveAutkIds(1000);
  const viewport = document.body.appendChild(document.createElement('div'));
  viewport.style.cssText = 'width:540px;height:360px';
  const host = viewport.appendChild(document.createElement('div'));
  const rows = Array.from({ length: 32 }, (_, i) => ({
    id: String(i), label: 'Block ' + i, history: [], open: vi.fn(),
  })).reverse();
  const select = vi.fn();
  const draw = (year: number, ascending: boolean) => renderMatrix(host, rows, {
    heading: 'Block', viewport, controls: host, note: document.createElement('div'), additionalResizeTarget: host,
    years: [2020, 2021], year, selected: '0', sortYear: year, ascending,
    value: row => Number(row.id), baseline: () => null, format: String,
    colorMap: historyColorScale(true, [0, 31]).config, lineages: new Map(), groupColors: new Map(),
    toggleSeries: vi.fn(), hover: vi.fn(), select, selectYear: vi.fn(), sort: vi.fn(),
  });
  const selected = () => host.querySelector<SVGRectElement>('.autkPartial')?.dataset.matrixKey;
  let matrix = draw(2020, true);
  try {
    expect(selected()).toBe('cell:0:2020');
    const page = host.querySelector<HTMLInputElement>('.pagination-page input')!;
    const go = (value: string) => {
      page.value = value;
      page.dispatchEvent(new Event('change'));
    };
    go('2');
    expect(selected()).toBeUndefined();
    expect(host.querySelector('[data-row="0"]')).toBeNull();
    go('1');
    expect(selected()).toBe('cell:0:2020');
    matrix.dispose();
    matrix = draw(2021, false);
    expect(selected()).toBe('cell:0:2021');
    const last = host.querySelector<HTMLInputElement>('.pagination-page input')!;
    expect(Number(last.value)).toBeGreaterThan(1);
    host.querySelector('.autkMark[data-matrix-key="cell:0:2020"]')!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(select).toHaveBeenLastCalledWith('0', 2020);
  } finally {
    matrix.dispose();
    viewport.remove();
  }
});

it('restores a histogram rectangle only for adjacent bins regardless of session ID order', () => {
  const host = document.body.appendChild(document.createElement('div'));
  const collection = ensureAutkIds({ type: 'FeatureCollection', features: [401, 93, 402].map((autkId, i) => ({
    type: 'Feature' as const, geometry: null, autkId, properties: { bin: String(i), count: i + 1 },
  })) });
  const [first, second, third] = collection.features;
  const plot = new AutkPlot(host, {
    type: 'barchart', attributes: { axis: ['bin', 'count'] }, events: [PlotEvent.BRUSH_X], collection,
  });
  try {
    const brush = host.querySelector<SVGRectElement>('.autkBrush .selection')!;
    restoreHistogramBrush(plot, [first, second]);
    expect(plot.selection).toEqual([401, 93]);
    expect(brush.style.display).not.toBe('none');
    restoreHistogramBrush(plot, [first, third]);
    expect(plot.selection).toEqual([401, 402]);
    expect(brush.style.display).toBe('none');
  } finally {
    plot.destroy();
    host.remove();
  }
});
