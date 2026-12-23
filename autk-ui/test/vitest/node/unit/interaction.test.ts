import { describe, expect, it } from 'vitest';
import { type GridRegionSettings, bindGrid, navigationIndex, sizeState, table } from '../../../../src/dom';

describe('shared keyboard navigation', () => {
  it('wraps both ways and ignores keys on the other axis', () => {
    expect(navigationIndex('ArrowLeft', 0, 3)).toBe(2);
    expect(navigationIndex('ArrowRight', 2, 3)).toBe(0);
    expect(navigationIndex('ArrowDown', 0, 3)).toBeUndefined();
    expect(navigationIndex('ArrowDown', 2, 3, 'vertical')).toBe(0);
    expect(navigationIndex('ArrowUp', 0, 3, 'vertical')).toBe(2);
    expect(navigationIndex('Home', 2, 3)).toBe(0);
    expect(navigationIndex('End', 0, 3, 'vertical')).toBe(2);
  });

  it('leaves empty groups and unrelated keys alone', () => {
    expect(navigationIndex('Home', 0, 0)).toBeUndefined();
    expect(navigationIndex('Escape', 1, 3)).toBeUndefined();
  });
});

it('rejects ambiguous table headings before touching the DOM', () => {
  expect(() => table({ caption: 'Scores', columns: ['City', 'Score'], rows: [['Boston']] })).toThrow(RangeError);
});

describe('grid definitions', () => {
  it('rejects invalid templates before changing the mounted layout', () => {
    const host = {} as HTMLElement;
    for (const options of [
      { areas: ['a a', 'a b'] },
      { areas: ['a', 'a b'] },
      { areas: ['a'], responsive: [{ below: -1, areas: ['a'] }] },
      { areas: ['a'], responsive: [{ heightBelow: 160, areas: ['b'] }] },
    ]) {
      expect(() => bindGrid(host, { regions: {}, ...options })).toThrow(RangeError);
    }
  });
});

it('rejects ambiguous tracks, inverted bounds and invalid snap points before mounting controls', () => {
  const host = {} as HTMLElement;
  const map = {} as HTMLElement;
  const details = { content: {} as HTMLElement, resizable: true };
  const options = { areas: ['map details'], regions: { map, details } };
  const cases: Partial<Parameters<typeof bindGrid>[1]>[] = [
    { columns: ['100px', '200px'] },
    { columns: ['repeat(2, 1fr)'] },
    { areas: ['map details', 'a b'] },
    { regions: { map, details: { ...details, minSize: 400, maxSize: 240 } } },
    { snapPoints: { details: [0.5, 0.2] } },
    { snapPoints: { map: [0.5, 0.8] } },
  ];
  for (const invalid of cases) {
    expect(() => bindGrid(host, { ...options, ...invalid })).toThrow(RangeError);
  }
});

describe('size preferences', () => {
  it('restores pixel and fractional sizes after temporary constraints and collapse', () => {
    const events: (boolean | number)[] = [];
    const state = sizeState({
      initiallyCollapsed: true,
      snapPoints: [0.4, 0.8],
      onSizeChange: (value) => events.push(value),
      onCollapsedChange: (value) => events.push(value),
    });
    const range = { available: 600, min: 60, max: 550, value: 300 };
    state.expand();
    state.expand();
    state.resize(310, range);
    expect(state.bounds({ ...range, max: 160 }).value).toBe(160);
    expect(state.bounds(range).value).toBe(310);
    state.resize(480, range);
    state.collapse();
    state.toggle();
    expect(state.bounds({ ...range, available: 400 }).value).toBe(320);
    expect(events).toEqual([false, 310, 480, true, false]);
  });

  it('validates region settings before mounting, including overrides and flexible siblings', () => {
    const host = {} as HTMLElement;
    const content = {} as HTMLElement;
    const options = {
      areas: ['view side'],
      regions: { view: { content, minSize: 160 }, side: { content, resizable: true, collapsible: true } },
    };
    const overrides: Record<string, GridRegionSettings>[] = [
      { side: { snapPoints: [0.8, 0.2] } },
      { view: { maxSize: 90 } },
      { missing: { minSize: 80 } },
      { side: { collapsible: false, initiallyCollapsed: true } },
    ];
    for (const regions of overrides) {
      expect(() =>
        bindGrid(host, { ...options, responsive: [{ below: 500, areas: ['view', 'side'], regions }] }),
      ).toThrow(RangeError);
    }
  });
});
