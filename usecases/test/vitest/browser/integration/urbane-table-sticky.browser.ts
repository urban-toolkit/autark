import { afterEach, expect, it } from 'vitest';
import type { FeatureCollection } from 'geojson';
import { AutkPlot, PlotEvent } from '@urban-toolkit/autk-plot';

let stylesheet: HTMLLinkElement;
afterEach(() => {
    stylesheet?.remove();
    document.body.classList.remove('autk-ui-root');
    document.body.replaceChildren();
});

it('keeps Urbane sticky names opaque when unselected and retains selection colors', async () => {
    document.body.classList.add('autk-ui-root');
    stylesheet = document.createElement('link');
    stylesheet.rel = 'stylesheet';
    stylesheet.href = '/usecases/src/urbane/main.css';
    await new Promise<void>((resolve, reject) => {
        stylesheet.onload = () => resolve();
        stylesheet.onerror = () => reject(new Error('Could not load Urbane styles.'));
        document.head.append(stylesheet);
    });
    const host = document.body.appendChild(document.createElement('div'));
    host.id = 'plotBodyTable';
    host.className = 'autk-table-theme';
    host.style.width = '200px';
    const collection: FeatureCollection = { type: 'FeatureCollection', features: ['First neighborhood', 'Second neighborhood'].map(label => ({
        type: 'Feature', geometry: { type: 'Point', coordinates: [0, 0] },
        properties: { label, a: 'A long value in another column', b: 'Another long value in the final column' },
    })) };
    const plot = new AutkPlot(host, { type: 'table', collection, width: 200,
        attributes: { axis: ['label', 'a', 'b'] }, events: [PlotEvent.CLICK] });
    expect(getComputedStyle(host.querySelector('table')!).fontFamily).toBe(getComputedStyle(document.body).fontFamily);
    const row = host.querySelector<HTMLTableRowElement>('tbody tr')!;
    const cell = row.querySelector<HTMLTableCellElement>('td')!;
    const scroller = host.querySelector<HTMLElement>('.autk-table-container')!;
    expect(scroller.scrollWidth).toBeGreaterThan(scroller.clientWidth);
    const initialLeft = cell.getBoundingClientRect().left;
    scroller.scrollLeft = 90;
    expect(cell.getBoundingClientRect().left).toBeCloseTo(initialLeft);
    expect(getComputedStyle(cell).backgroundColor).toBe('rgb(255, 255, 255)');
    plot.instance.setSelection([0]);
    expect(getComputedStyle(cell).backgroundColor).toBe(getComputedStyle(row).backgroundColor);
    expect(getComputedStyle(cell).backgroundColor).not.toBe('rgba(0, 0, 0, 0)');
    plot.instance.setSelection([]);
    expect(getComputedStyle(cell).backgroundColor).toBe('rgb(255, 255, 255)');
});
