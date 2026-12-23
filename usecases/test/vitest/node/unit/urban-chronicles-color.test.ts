import { hsl } from 'd3';
import { expect, it } from 'vitest';
import { geometryParentColors, historyColorScale, missingColor, lineageColors } from '../../../../src/chronicles/color';

it('uses percentile limits and clamps the colors of outliers', () => {
  const values = [...Array.from({ length: 100 }, (_, index) => index), 20_000];
  const scale = historyColorScale(true, values);
  expect(scale.domain).toEqual([2, 98]);
  expect(scale.color(2)).toBe('rgb(247, 252, 245)');
  expect(scale.color(98)).toBe('rgb(0, 68, 27)');
  expect(scale.gradient).toMatch(/#f7fcf5.*#00441b/);
  expect(scale.color(0)).toBe(scale.color(2));
  expect(scale.color(20_000)).toBe(scale.color(98));
  expect(scale.color(null)).toBe(missingColor);
});

it('centers changes on zero and keeps sparse changes visible', () => {
  const scale = historyColorScale(false, [...Array(100).fill(0), -20, -10, 10]);
  expect(scale.domain[0]).toBeCloseTo(-19.6);
  expect(scale.domain[1]).toBe(0);
  expect(scale.domain[2]).toBeCloseTo(19.6);
  expect(scale.color(0)).toBe('rgb(242, 239, 238)');
  expect(scale.color(-20)).toBe('rgb(103, 0, 31)');
  expect(scale.color(20)).toBe('rgb(5, 48, 97)');
  expect(scale.gradient).toMatch(/#67001f.*#f2efee.*#053061/);
  expect(new Set(Array.from({ length: 21 }, (_, index) => scale.color(index - 10))).size).toBe(21);
  expect(historyColorScale(true, [...Array(100).fill(0), 10]).domain).toEqual([0, 10]);
});

it('assigns one stable color to all members of a lineage', () => {
  const lineages = new Map([
    ['2017/A', '2017/A'],
    ['2017/B', '2017/A'],
    ['2018/C', '2017/A'],
    ['2021/D', '2017/A'],
    ['2025/X', '2025/X'],
  ]);
  const colors = lineageColors(lineages);
  expect([...colors.keys()]).toEqual(['2017/A', '2025/X']);
  expect(new Set(colors.values()).size).toBe(2);
  expect(lineageColors(new Map([...lineages].reverse()))).toEqual(colors);
});

it('separates violet and magenta lineages from green and gold parents', () => {
  const ids = Array.from({ length: 40 }, (_, index) => String(100 + index));
  const lineages = lineageColors(new Map(ids.slice(0, 8).map((id) => [id, id])));
  const parents = geometryParentColors(ids);
  expect(new Set(lineages.values()).size).toBe(8);
  for (const color of lineages.values()) {
    expect(hsl(color).h).toBeGreaterThan(235);
    expect(hsl(color).h).toBeLessThan(340);
  }
  for (const color of parents.values()) {
    expect(hsl(color).h).toBeGreaterThan(45);
    expect(hsl(color).h).toBeLessThan(160);
  }
});

it('gives distinct colors to Geometry parents beyond the eight lineage swatches', () => {
  const ids = Array.from({ length: 40 }, (_, index) => String(100 + index));
  const colors = geometryParentColors([...ids, ids[0]]);
  expect(colors.size).toBe(ids.length);
  expect(new Set(colors.values()).size).toBe(ids.length);
  expect(geometryParentColors([...ids].reverse())).toEqual(colors);
});
