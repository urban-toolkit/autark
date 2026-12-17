import { describe, expect, it } from 'vitest';
import type { FeatureCollection } from 'geojson';
import { AutkPlot, PlotEvent, checkTransform, registeredTransform } from '../src';

describe('public plot feature identities', () => {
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
            expect(target.getFeatureIndex().idAt(0)).toBe(43);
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
            expect(source.getFeatureIndex().idAt(0)).toBe(43);
            expect(source.selection).toEqual([41]);
            collection.features.reverse();
            const before = target.getFeatureIndex();
            expect(() => target.updateCollection({ ...collection, features: [
                { ...collection.features[1], properties: {} },
            ] })).toThrow();
            expect(target.getFeatureIndex()).toBe(before);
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
            const ids = plot.getFeatureIndex().idsAt([0]);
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
