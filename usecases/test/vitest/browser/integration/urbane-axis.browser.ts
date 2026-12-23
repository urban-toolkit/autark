import { expect, it } from 'vitest';
import type { FeatureCollection } from 'geojson';
import type { AutkId } from '@urban-toolkit/autk-core';
import { UrbanePlots } from '../../../../src/urbane/src/plot';

it('links colors after width-only redraws and preserves sorting and IDs when scores change', async () => {
  const chart = document.createElement('div');
  const table = document.createElement('div');
  for (const host of [chart, table]) {
    host.style.cssText = 'width:600px;height:270px';
    document.body.append(host);
  }
  const data: FeatureCollection = {
    type: 'FeatureCollection',
    features: [90, 22, 7].map((autkId, i) => ({
      type: 'Feature',
      autkId,
      geometry: { type: 'Point', coordinates: [i, 0] },
      properties: {
        ntaname: ['Alpha', 'Beta', 'Gamma'][i],
        compute: { score: i / 3 },
        sjoin: { count: { school: i }, avg: { skyExposure: i / 4 } },
      },
    })),
  };
  const plots = new UrbanePlots(chart, table);
  const colors: string[] = [];
  let selected: AutkId[] = [];
  const school = 'sjoin.count.school';
  const axis = () =>
    Array.from(chart.querySelectorAll('text')).find((node) => node.textContent?.toLowerCase() === 'school')!;
  const click = (node: Element) => node.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  const firstRow = () => table.querySelector('tbody tr')!;
  try {
    plots.show(
      'neighborhoods',
      ['school'],
      data,
      (ids) => (selected = ids),
      [school, 'compute.score'],
      'compute.score',
      (field) => colors.push(field),
    );
    await new Promise((resolve) => setTimeout(resolve, 100));
    const original = axis();
    (original as SVGElement).focus();
    click(original);
    chart.style.width = '430px';
    for (let i = 0; i < 60 && original.isConnected; i++) await new Promise((resolve) => setTimeout(resolve, 20));
    expect(original.isConnected).toBe(false);
    expect(document.activeElement).toBe(axis());
    click(axis());
    expect(colors).toEqual([school, 'none']);
    for (const key of ['Enter', ' ']) {
      axis().dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
    }
    expect(colors).toEqual([school, 'none', school, 'none']);
    expect(axis().getAttribute('aria-pressed')).toBe('false');
    click(table.querySelector('th')!);
    expect(firstRow().textContent).toContain('Gamma');
    click(firstRow());
    expect(selected).toEqual([7]);
    plots.updateScores('neighborhoods', { ...data, features: [...data.features].reverse() }, []);
    plots.setSelection([]);
    expect(firstRow().textContent).toContain('Gamma');
    click(axis());
    expect(colors).toEqual([school, 'none', school, 'none', school]);
  } finally {
    chart.remove();
    table.remove();
  }
});
