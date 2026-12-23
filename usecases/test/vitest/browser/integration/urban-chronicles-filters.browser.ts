import { expect, it, vi } from 'vitest';
import { lotFilterPlots } from '../../../../src/chronicles/lot-filter-plots';
import { readPlotFilters, writePlotFilters } from '../../../../src/chronicles/lot-filter-model';

it('keeps the applied lot filter when an edited expression fails validation', () => {
  const saved = writePlotFilters({
    expression: 'F1 AND NOT F4',
    conditions: [
      { id: 'F1', attribute: 'lotarea', range: [2000, 5000] },
      { id: 'F4', attribute: 'landuse', range: ['09'] },
    ],
  });
  const host = document.body.appendChild(document.createElement('div'));
  const apply = vi.fn();
  const editor = lotFilterPlots(host, apply);
  try {
    // Restore cards while collapsed, before any plots or DB queries begin.
    editor.sync({ borough: 'BK', lots: { kind: 'neighborhood', region: 'BK09' }, year: 2020 },
      readPlotFilters(saved), false);
    const form = host.querySelector('form')!;
    const expression = form.querySelector('input')!;
    expect(expression.value).toBe('F1 AND NOT F4');
    expression.value = 'F1 OR F2';
    form.requestSubmit();
    expect(apply).not.toHaveBeenCalled();
    expect(form.textContent).toContain('Brush a range on F2');
    expression.value = 'F1 AND NOT F4';
    form.requestSubmit();
    expect(apply).toHaveBeenCalledTimes(1);
    expect(writePlotFilters(apply.mock.calls[0][0])).toBe(saved);
  } finally {
    editor.dispose();
    host.remove();
  }
});
