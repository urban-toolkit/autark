import { checkTransform } from '@urban-toolkit/autk-plot';
import { expect, it } from 'vitest';
import { matrixTransform } from '../src/urban-chronicles/matrix-plot';

const locations = [
  { location: 'b', label: 'Block 2', values: [null, 50] },
  { location: 'a', label: 'Block 1', values: [30, 20] },
  { location: 'c', label: 'Block 10', values: [10, 40] },
];
const collection = {
  type: 'FeatureCollection' as const,
  features: locations.map((properties) => ({ type: 'Feature' as const, geometry: null, properties })),
};
const rows = locations.map((location, index) => ({ ...location, autkIds: [index] }));
const options = { years: [2020, 2021], sortYear: null, ascending: true, page: 0, pageSize: 2 };

it('expands a page of naturally sorted locations into cells with source feature positions', () => {
  const page = matrixTransform.run(rows, options, []);

  expect(checkTransform(matrixTransform, collection, options)).toEqual([]);
  expect(page.rows.map(({ y, x, value, autkIds }) => [y, x, value, autkIds])).toEqual([
    ['a', '2020', 30, [1]],
    ['a', '2021', 20, [1]],
    ['b', '2020', null, [0]],
    ['b', '2021', 50, [0]],
  ]);
  expect(page.provenance.rowIds).toEqual(['cell:1:2020', 'cell:1:2021', 'cell:0:2020', 'cell:0:2021']);
});

it('keeps missing values below numeric values and opens the page containing a linked location', () => {
  for (const ascending of [true, false]) {
    const config = { ...options, sortYear: 2020, ascending, anchor: 'b' };
    const page = matrixTransform.run(rows, config, []);

    expect(page.page).toBe(1);
    expect(page.rows.map(({ y }) => y)).toEqual(['b', 'b']);
    expect(checkTransform(matrixTransform, collection, config)).toEqual([]);
  }
});

it('groups a lineage across years, orders lots by first observation, and leaves singletons last', () => {
  const lots = [
    { location: 'a', label: 'Lot 1', values: [null, 1], lineages: [null, '20'], observed: [false, true], autkIds: [0] },
    { location: 'b', label: 'Lot 2', values: [2, null], lineages: ['20', null], observed: [true, false], autkIds: [1] },
    { location: 'c', label: 'Lot 3', values: [3, 3], lineages: [null, null], observed: [true, true], autkIds: [2] },
    { location: 'd', label: 'Lot 4', values: [4, null], lineages: ['10', null], observed: [true, false], autkIds: [3] },
  ];
  const config = { ...options, pageSize: 4, colorByLineage: true };
  const order = (year: number, sortYear: number | null = null) =>
    matrixTransform.run(lots, { ...config, year, sortYear }, []).rows.filter(({ x }) => x === '2021');
  for (const year of [2020, 2021]) {
    expect(order(year).map(({ y, lineage, observed }) => [y, lineage, observed])).toEqual([
      ['d', null, false],
      ['b', null, false],
      ['a', '20', true],
      ['c', null, true],
    ]);
  }
  expect(order(2021, 2021).map(({ y }) => y)).toEqual(['b', 'a', 'd', 'c']);
});
