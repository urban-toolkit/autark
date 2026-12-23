import { applyCollectionChanges } from '@urban-toolkit/autk-core';
import { describe, expect, it } from 'vitest';
import type { FeatureCollection, Geometry } from 'geojson';
import { AutkPlot, PlotEvent, checkTransform, registeredTransform } from '../../../../src';

describe('public plot feature identities', () => {
    it('uses properties and source IDs across mixed, null and empty collections', () => {
        const geometries: (Geometry | null)[] = [null, { type: 'Point', coordinates: [0, 0] },
            { type: 'LineString', coordinates: [[0, 0], [1, 1]] }];
        const collection: FeatureCollection<Geometry | null> = {
            type: 'FeatureCollection', features: geometries.map((geometry, i) => ({
                type: 'Feature', geometry, autkId: 31 + i, properties: { x: i, y: i + 2 },
            })),
        };
        const host = document.body.appendChild(document.createElement('div'));
        const plot = new AutkPlot(host, { type: 'scatterplot', collection, attributes: { axis: ['x', 'y'] } });
        try {
            const marks = () => host.querySelectorAll('circle.autkMark');
            expect(marks()).toHaveLength(3);
            expect([plot.getFeatureIds()[0], plot.getFeatureIds()[1], plot.getFeatureIds()[2]]).toEqual([31, 32, 33]);
            plot.updateCollection({ type: 'FeatureCollection', features: [] });
            expect(marks()).toHaveLength(0);
        } finally {
            plot.destroy();
            host.remove();
        }
    });

    it('restores a saved selection on sorted marks and rolls back failed replacements', () => {
        const collection: FeatureCollection<null> = {
            type: 'FeatureCollection',
            features: [43, 41].map(autkId => ({
                type: 'Feature', autkId, geometry: null, properties: { x: autkId, y: autkId },
            })),
        };
        const host = document.body.appendChild(document.createElement('div'));
        const plot = new AutkPlot(host, {
            type: 'scatterplot', collection, attributes: { axis: ['x', 'y'] },
            transform: { preset: 'sort' }, events: [PlotEvent.BRUSH, PlotEvent.HOVER],
        });
        try {
            const index = plot.getFeatureIds();
            const marks = () => host.querySelectorAll<SVGCircleElement>('circle.autkMark');
            const brush = () => host.querySelector<SVGRectElement>('.autkBrush .selection')!;
            const hovers: number[][] = [];
            plot.events.on(PlotEvent.HOVER, event => hovers.push(event.selection));
            plot.setBrushExtent({ pixels: { x: [10, 80], y: [20, 70] } }, { selection: [index[0]] });
            expect(plot.selection).toEqual([43]);
            expect(brush().getAttribute('width')).toBe('70');
            marks()[0].dispatchEvent(new MouseEvent('mouseenter'));
            expect(hovers).toEqual([[41]]);
            const hoveredFill = marks()[0].style.fill;
            const selectedFill = marks()[1].style.fill;
            expect(() => plot.updateCollection({ ...collection, features: [
                { ...collection.features[0], properties: {} },
            ] })).toThrow();
            expect(plot.getFeatureIds()).toEqual(index);
            expect(plot.selection).toEqual([43]);
            expect(brush().getAttribute('width')).toBe('70');
            expect(marks()[0].style.fill).toBe(hoveredFill);
            expect(marks()[1].style.fill).toBe(selectedFill);
            expect(hovers).toEqual([[41]]);
            plot.updateCollection({ ...collection, features: [...collection.features].reverse() });
            expect(plot.selection).toEqual([43]);
            expect(brush().style.display).toBe('none');
            expect(marks()[0].style.fill).not.toBe(hoveredFill);
            plot.setBrushExtent(null);
            expect(plot.selection).toEqual([]);
        } finally {
            plot.destroy();
            host.remove();
        }
    });

    it('emits a shared ID and resolves it in another plot with a different source order', () => {
        const collection: FeatureCollection<null> = {
            type: 'FeatureCollection',
            features: [41, 43].map((autkId, value) => ({
                type: 'Feature' as const, autkId, geometry: null, properties: { value, category: String(value) },
            })),
        };
        const sourceHost = document.body.appendChild(document.createElement('div'));
        const targetHost = document.body.appendChild(document.createElement('div'));
        const config = { type: 'table', attributes: { axis: ['value'] }, events: [PlotEvent.CLICK] } as const;
        const source = new AutkPlot(sourceHost, { ...config, attributes: { axis: ['value'] }, events: [PlotEvent.CLICK], collection });
        const target = new AutkPlot(targetHost, { ...config, attributes: { axis: ['value'] }, events: [PlotEvent.CLICK],
            collection: { ...collection, features: [...collection.features].reverse() } });
        try {
            expect(source.events).toBe(source.instance.events);
            expect(target.getFeatureIds()[0]).toBe(43);
            let emitted: number[] = [];
            source.events.on(PlotEvent.CLICK, ({ selection, shares, datum }) => {
                expect(datum?.autkIds).toEqual([41]);
                emitted = selection;
                target.setSelection(selection, shares);
            });
            sourceHost.querySelector('tbody tr')!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
            expect(emitted).toEqual([41]);
            expect(target.selection).toEqual([41]);
            expect(target.instance.selection).toEqual([41]);
            expect(target.provenance.direct(target.selection)[0].ids).toEqual(['feature:41']);
            collection.features.reverse();
            source.draw();
            expect(source.instance['_data'][0]).toMatchObject({ value: 0, autkIds: [41] });
            source.updateCollection(collection);
            expect(source.getFeatureIds()[0]).toBe(43);
            expect(source.selection).toEqual([41]);
            collection.features.reverse();
            const before = target.getFeatureIds();
            expect(() => target.updateCollection({ ...collection, features: [
                { ...collection.features[1], properties: {} },
            ] })).toThrow();
            expect(target.getFeatureIds()).toEqual(before);
            expect(target.selection).toEqual([41]);
            target.updateCollection({ ...collection, features: [collection.features[0]] });
            expect(target.selection).toEqual([41]);
            expect(target.instance.selection).toEqual([41]);
        } finally {
            source.destroy();
            target.destroy();
            sourceHost.remove();
            targetHost.remove();
        }
    });

    it('replays grouped shares by ID after reordering and drops absent IDs without emitting clicks', () => {
        const collection: FeatureCollection<null> = {
            type: 'FeatureCollection',
            features: [88, 0, 1].map((autkId, value) => ({
                type: 'Feature', autkId, geometry: null, properties: { value },
            })),
        };
        const host = document.body.appendChild(document.createElement('div'));
        const plot = new AutkPlot(host, {
            type: 'scatterplot', collection, attributes: { axis: ['value', 'value'] }, events: [PlotEvent.CLICK],
        });
        try {
            let clicks = 0;
            plot.events.on(PlotEvent.CLICK, () => { clicks++; });
            const selected = [plot.getFeatureIds()[0], plot.getFeatureIds()[2]];
            const shares = Object.fromEntries(selected.map(id => [id, { feature: { selectedUnits: 1, totalUnits: 4 } }]));
            plot.setSelection(selected, shares);
            const partial = () => host.querySelector('.autkPartial[data-autk-provenance="mark:feature:88"]');
            const radius = partial()?.getAttribute('r');
            expect(Number(radius)).toBeGreaterThan(0);
            expect(() => plot.updateCollection({ ...collection, features: [
                { ...collection.features[0], properties: {} },
            ] })).toThrow();
            expect(plot.selection).toEqual(selected);
            expect(partial()?.getAttribute('r')).toBe(radius);
            const edited = applyCollectionChanges(collection, [
                { op: 'set', id: selected[0], path: ['value'], value: 100 },
            ]).collection;
            plot.updateCollection({ ...edited, features: [edited.features[1], edited.features[0]] });
            expect(plot.selection).toEqual([88]);
            expect(partial()?.getAttribute('r')).toBe(radius);
            expect(host.querySelectorAll('.autkPartial')).toHaveLength(1);
            plot.setSelection([selected[1]], shares);
            expect(plot.selection).toEqual([]);
            expect(host.querySelectorAll('.autkPartial')).toHaveLength(0);
            expect(clicks).toBe(0);
        } finally {
            plot.destroy();
            host.remove();
        }
    });

    it('preserves sparse IDs through filtering, binning and inverse queries', () => {
        const collection: FeatureCollection<null> = {
            type: 'FeatureCollection',
            features: [990, 12, 731, 8].map((autkId, i) => ({
                type: 'Feature' as const, autkId, geometry: null, properties: { value: [1, 0, 1, 10][i] },
            })),
        };
        expect(checkTransform(registeredTransform('binning-1d'), collection, { bins: 2 }, ['value'])).toEqual([]);
        const plot = new AutkPlot(document.createElement('div'), {
            type: 'barchart', collection, attributes: { axis: ['value', '@transform'] },
            filter: { attribute: 'value', op: '>', value: 0 },
            transform: { preset: 'binning-1d', options: { bins: 2 } },
        });
        try {
            const ids = [plot.getFeatureIds()[0]];
            const path = plot.provenance.direct(ids);
            expect(path[1].ids).toEqual(['kept:990']);
            const inverse = plot.provenance.inverse(path[path.length - 1].ids);
            expect(inverse[inverse.length - 1].ids.sort()).toEqual(['feature:731', 'feature:990']);
            expect(plot.instance['_data'][0].autkIds).toEqual([990, 731]);
        } finally {
            plot.destroy();
        }
    });
});
