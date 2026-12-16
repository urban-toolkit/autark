import { expect, it, vi } from 'vitest';
import { historyColorScale, missingColor } from '../../src/urban-chronicles/color';
import { renderMatrix } from '../../src/urban-chronicles/matrix';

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
