import { expect, it } from 'vitest';
import {
  emptyPlotFilters,
  histogramBins,
  plotFilterPredicate,
  readPlotFilters,
  writePlotFilters,
  type LotCondition,
} from '../src/urban-chronicles/lot-filter-model';

const conditions: LotCondition[] = [
  { id: 'F1', attribute: 'lotarea', range: [10, 20] },
  { id: 'F2', attribute: 'bldgclass', range: ["A'1", 'B2'] },
  { id: 'F3', attribute: 'numbldgs', range: [2, 3] },
];

it('builds exact integer bins with empty ranges still represented', () => {
  const bins = histogramBins('lotarea', [
    { value: 100, count: 2 },
    { value: 105, count: 7 },
    { value: 110, count: 3 },
    { value: 123, count: 1 },
  ]);
  expect(bins[0]).toEqual({ label: '100–101', count: 2, range: [100, 101] });
  expect(bins[1]).toEqual({ label: '102–103', count: 0, range: [102, 103] });
  expect(bins.at(-1)).toEqual({ label: '122–123', count: 1, range: [122, 123] });
  expect(bins.reduce((sum, bin) => sum + bin.count, 0)).toBe(13);
  expect(histogramBins('landuse', [{ value: '01', count: 4 }])).toEqual([{ label: '01', count: 4, range: ['01'] }]);
});

it('uses lot-weighted percentiles while retaining zeros and exact outlier ranges', () => {
  const bins = histogramBins('lotarea', [
    { value: 0, count: 2000 },
    { value: 1, count: 1 },
    { value: 500, count: 49 },
    { value: 560, count: 49 },
    { value: 1_000_000, count: 1 },
  ]);
  expect(bins[0]).toEqual({ label: '0', count: 2000, range: [0, 0] });
  expect(bins[1]).toMatchObject({ count: 1, range: [1, 499], tail: 'lower' });
  expect(bins[2]).toMatchObject({ count: 49, range: [500, 505] });
  expect(bins.at(-2)).toMatchObject({ count: 49, range: [554, 560] });
  expect(bins.at(-1)).toMatchObject({ count: 1, range: [561, 1_000_000], tail: 'upper' });
  expect(bins.reduce((sum, bin) => sum + bin.count, 0)).toBe(2100);
  expect(bins.length).toBeLessThanOrEqual(12);
});

it('preserves a zero-only distribution and a central bin with a single repeated value', () => {
  expect(histogramBins('officearea', [{ value: 0, count: 120 }])).toEqual([{ label: '0', count: 120, range: [0, 0] }]);
  const bins = histogramBins('numbldgs', [
    { value: 1, count: 999 },
    { value: 260, count: 1 },
  ]);
  expect(bins.map(({ range, count }) => [range, count])).toEqual([
    [[1, 1], 999],
    [[2, 260], 1],
  ]);
});

it('combines histogram conditions with Boolean precedence and quoted category values', () => {
  const expression = 'F1 or F2 and not F3';
  const first = 'coalesce(lotarea BETWEEN 10 AND 20, false)';
  const second = "coalesce(bldgclass IN ('A''1', 'B2'), false)";
  const third = 'coalesce(numbldgs BETWEEN 2 AND 3, false)';
  expect(plotFilterPredicate({ expression, conditions })).toBe(`(${first} OR (${second} AND (NOT ${third})))`);
  expect(plotFilterPredicate({ expression: '(F1 OR F2) AND F3', conditions })).toBe(
    `((${first} OR ${second}) AND ${third})`,
  );
  expect(plotFilterPredicate({ expression: '', conditions })).toBe(`(${first} AND ${second} AND ${third})`);
  expect(readPlotFilters(writePlotFilters({ expression, conditions }))).toEqual({ expression, conditions });
});

it('combines a rectangular scatter brush with a histogram filter and restores it from a shared URL', () => {
  const filters = {
    expression: 'F2 OR F4',
    conditions: [
      conditions[1],
      {
        id: 'F4',
        kind: 'scatter',
        x: 'lotarea',
        y: 'assesstot',
        range: { x: [100.25, 200.75], y: [50, 100.25] },
      },
    ] satisfies LotCondition[],
  };
  expect(plotFilterPredicate(filters)).toBe(
    "(coalesce(bldgclass IN ('A''1', 'B2'), false) OR coalesce(lotarea BETWEEN 100.25 AND 200.75 AND assesstot BETWEEN 50 AND 100.25, false))",
  );
  expect(readPlotFilters(writePlotFilters(filters))).toEqual(filters);
});

it('rejects a scatter filter with a categorical axis, a missing range, or reversed bounds', () => {
  const valid = { id: 'F1', kind: 'scatter', x: 'lotarea', y: 'assesstot', range: { x: [10, 20], y: [30, 40] } };
  for (const condition of [
    { ...valid, x: 'landuse' },
    { ...valid, range: { x: [10, 20] } },
    { ...valid, range: { x: [10, 20], y: [40, 30] } },
  ]) {
    expect(readPlotFilters(JSON.stringify({ expression: 'F1', conditions: [condition] }))).toBe(emptyPlotFilters);
  }
});

it('rejects invalid references and URL filter state', () => {
  expect(() => plotFilterPredicate({ expression: 'F1 OR F4', conditions })).toThrow('Brush a range on F4');
  expect(() => plotFilterPredicate({ expression: 'F1 OR (F2', conditions })).toThrow('Close the parenthesis');
  expect(() => plotFilterPredicate({ expression: 'F1; SELECT 1', conditions })).toThrow();
  expect(
    readPlotFilters(
      JSON.stringify({ expression: 'F1', conditions: [{ id: 'F1', attribute: 'invalid', range: [10, 20] }] }),
    ),
  ).toBe(emptyPlotFilters);
  expect(
    readPlotFilters(
      JSON.stringify({ expression: 'F1', conditions: [{ id: 'F1', attribute: 'lotarea', range: [20, 10] }] }),
    ),
  ).toBe(emptyPlotFilters);
});
