import { expect, it } from 'vitest';
import type { Footprint } from '../../../../src/chronicles/parcel-history';
import { paintFootprintOutlines, renderParcelHistory } from '../../../../src/chronicles/parcel-history-plot';
import '../../../../src/chronicles/main.css';

it('keeps the same blue outline above neighboring footprints after a Geometry click', () => {
  const host = document.createElement('div');
  host.style.width = '450px';
  host.style.setProperty('--map-selection-color', '#5dade2');
  document.body.append(host);

  const year = 2012;
  const footprints: Footprint[] = ['left', 'right'].map((lot, index) => {
    const west = -74 + index * 0.001;
    const east = west + 0.001;
    return {
      key: `${year}/${lot}`,
      lot,
      year,
      shape: {
        type: 'Feature',
        properties: { id: lot, block: 701 },
        geometry: {
          type: 'Polygon',
          coordinates: [
            [
              [west, 40.75],
              [east, 40.75],
              [east, 40.751],
              [west, 40.751],
              [west, 40.75],
            ],
          ],
        },
      },
    };
  });
  let selected = 'left';
  const plot = renderParcelHistory(
    host,
    footprints,
    {
      periods: [{ start: year, end: year, lots: footprints.map((footprint) => ({ ...footprint, parent: null })) }],
      links: [],
      parentColors: new Map(),
      lineages: new Map(),
      isCurrent: (lot) => lot === selected,
    },
    (lot) => {
      selected = lot;
      for (const node of host.querySelectorAll<SVGPathElement>('.parcel-footprint')) {
        const current = node.dataset.lot === lot;
        node.toggleAttribute('data-current', current);
        node.setAttribute('aria-pressed', String(current));
      }
      paintFootprintOutlines(host);
    },
  );
  try {
    const snapshot = () => {
      const outline = host.querySelector<SVGPathElement>('.parcel-highlight-outline[data-selected]')!;
      const active = host.querySelector<SVGPathElement>('.parcel-footprint[data-current]')!;
      const style = getComputedStyle(outline);
      expect(outline.getAttribute('d')).toBe(active.getAttribute('d'));
      for (const footprint of host.querySelectorAll('.parcel-footprint')) {
        expect(Boolean(footprint.compareDocumentPosition(outline) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true);
      }
      return [style.stroke, style.strokeWidth, getComputedStyle(active).stroke];
    };
    const before = snapshot();
    expect(before[0]).toBe('rgb(93, 173, 226)');
    host.querySelector('[data-lot="right"]')!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(selected).toBe('right');
    expect(snapshot()).toEqual(before);
    host
      .querySelector('[data-lot="left"]')!
      .dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    expect(selected).toBe('left');
    expect(snapshot()).toEqual(before);
  } finally {
    plot.destroy();
    host.remove();
  }
});
