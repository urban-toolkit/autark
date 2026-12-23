import { describe, expect, it } from 'vitest';
import {
  lotAgeAt,
  parentLots,
  parcelLineages,
  parcelHistory,
  type Footprint,
} from '../../../../src/chronicles/parcel-history';

function footprint(year: number, lot: string, version = lot): Footprint {
  return {
    year,
    lot,
    key: `${year}/${lot}`,
    shape: {
      type: 'Feature',
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [0, 0],
            [0, 1],
            [1, 1],
            [0, 0],
          ],
        ],
      },
      properties: { id: version, block: 1 },
    },
  };
}

describe('parcel history', () => {
  it('follows splits and mergers in both directions and groups consecutive identical configurations', () => {
    const footprints = [
      footprint(2011, 'A'),
      footprint(2012, 'A'),
      footprint(2013, 'B'),
      footprint(2013, 'C'),
      footprint(2014, 'D'),
      footprint(2014, 'unrelated'),
    ];
    const links = [
      { from: '2011/A', to: '2012/A', overlap: 1 },
      { from: '2012/A', to: '2013/B', overlap: 1 },
      { from: '2012/A', to: '2013/C', overlap: 1 },
      { from: '2013/B', to: '2014/D', overlap: 1 },
      { from: '2013/C', to: '2014/D', overlap: 1 },
    ];
    const history = parcelHistory(footprints, links, [2011, 2012, 2013, 2014], 'B', parentLots(links));
    expect(history.periods.map(({ start, end, lots }) => [start, end, lots.map(({ lot }) => lot)])).toEqual([
      [2011, 2011, ['A']],
      [2012, 2012, ['A']],
      [2013, 2013, ['B', 'C']],
      [2014, 2014, ['D']],
    ]);
    expect(history.periods.map(({ lots }) => lots.map(({ parent }) => parent))).toEqual([
      [null],
      ['A'],
      ['A', 'A'],
      ['B'],
    ]);
    expect(history.links).toEqual(links);
  });

  it('keeps a boundary change for the same BBL and leaves years with no footprint disconnected', () => {
    const footprints = [
      footprint(2011, 'A', 'original'),
      footprint(2012, 'A', 'updated'),
      footprint(2014, 'A', 'updated'),
    ];
    const links = [{ from: '2011/A', to: '2012/A', overlap: 1 }];
    const history = parcelHistory(footprints, links, [2011, 2012, 2013, 2014], 'A', parentLots(links));
    expect(history.periods.map(({ start, end, lots }) => [start, end, lots.length])).toEqual([
      [2011, 2011, 1],
      [2012, 2012, 1],
      [2013, 2013, 0],
      [2014, 2014, 1],
    ]);
    expect(history.links).toEqual(links);
  });
});

describe('observed lot age', () => {
  it('starts at zero, uses calendar years, and leaves years without a record blank', () => {
    const history = [{ year: 2025 }, { year: 2011 }, { year: 2012 }];
    expect(lotAgeAt(history, 2011)).toBe(0);
    expect(lotAgeAt(history, 2012)).toBe(1);
    expect(lotAgeAt(history, 2025)).toBe(14);
    expect(lotAgeAt(history, 2024)).toBeNull();
    expect(lotAgeAt([], 2025)).toBeNull();
  });
});

describe('inferred parent lots', () => {
  it('uses the strongest overlap and gives siblings the same parent ID', () => {
    const parents = parentLots([
      { from: '2024/10', to: '2025/11', overlap: 5 },
      { from: '2024/20', to: '2025/11', overlap: 12 },
      { from: '2024/20', to: '2025/12', overlap: 4 },
      { from: '2024/30', to: '2025/11', overlap: 12 },
      { from: '2025/11', to: '2026/11', overlap: 12 },
    ]);
    expect(parents.get('2025/11')).toBe('20');
    expect(parents.get('2025/12')).toBe('20');
    expect(parents.get('2026/11')).toBe('20');
    expect(parents.has('2024/20')).toBe(false);
  });
});

it('puts all branches and continuations in one lineage and omits single-BBL histories', () => {
  const links = [
    { from: '2017/A', to: '2018/C', overlap: 10 },
    { from: '2017/B', to: '2018/C', overlap: 2 },
    { from: '2018/C', to: '2019/C', overlap: 20 },
    { from: '2019/C', to: '2020/C', overlap: 20 },
    { from: '2020/C', to: '2021/D', overlap: 20 },
    { from: '2020/C', to: '2021/E', overlap: 3 },
    { from: '2020/F', to: '2021/F', overlap: 10 },
    { from: '2024/B', to: '2025/B', overlap: 10 },
  ];
  const lineages = parcelLineages(links);
  expect([...lineages.keys()].sort()).toEqual(['2017/A', '2017/B', '2018/C', '2019/C', '2020/C', '2021/D', '2021/E']);
  expect(new Set(lineages.values())).toEqual(new Set(['2017/A']));
  expect(parcelLineages([...links].reverse())).toEqual(lineages);
});
