import { test } from 'vitest';
import { MapEvent, type MapClickEventData } from '@urban-toolkit/autk-map';
import { AutkPlot, PlotEvent } from '@urban-toolkit/autk-plot';
import { assert, mapCase, sparsePoints } from '../../../../autk-map/test/fixtures/map-scene';

test('Map and a reordered Plot exchange session IDs across a missing geometry', mapCase(async scene => {
    const { map } = scene;
    const { abc, sprites, pickCenter } = sparsePoints(scene);
    const plotHost = document.body.appendChild(document.createElement('div'));
    const plot = new AutkPlot(plotHost, {
        type: 'table', attributes: { axis: ['name'] }, events: [PlotEvent.CLICK],
        collection: { ...abc, features: [abc.features[2], abc.features[0]] },
    });
    const link = ({ kind, selection }: MapClickEventData) => {
        if (kind === 'feature') plot.setSelection(selection);
    };
    map.events.on(MapEvent.CLICK, link);
    plot.events.on(PlotEvent.CLICK, ({ selection }) => map.setSelection('abc', selection));
    try {
        const [a, b, c] = map.getFeatureIds('abc');
        assert(plot.hasFeature(a) && !plot.hasFeature(b) && plot.hasFeature(c), 'Plot membership must follow its own source');
        const hit = await pickCenter();
        assert(hit.hit === 43 && hit.selection.join() === '43' && plot.selection.join() === '43',
            'Component 1 must select C in the reordered plot');
        map.setSkipped('abc', plot.selection);
        assert((await pickCenter()).hit === null && !plot.selection.length, 'Hidden C must miss and clear the plot');
        map.setSkipped('abc', []);
        plotHost.querySelector('tr.autkMark')!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        assert(sprites.highlightedIds.join() === '1', 'Plot row zero must highlight component 1');
        const toggle = await pickCenter();
        assert(toggle.hit === 43 && !toggle.selection.length, 'Restored C must toggle off');
    } finally {
        map.events.off(MapEvent.CLICK, link);
        map.removeLayer('abc');
        plot.destroy();
        plotHost.remove();
    }
}));

for (const first of ['map', 'plot']) {
    test(`Shared identity when ${first} initializes first`, mapCase(async ({ map }) => {
        const features = [0, 1].map(i => ({
            type: 'Feature' as const, geometry: { type: 'Point' as const, coordinates: [1010 + i, 1020] },
            properties: { name: i === 0 ? 'West' : 'East' },
        }));
        const collection = { type: 'FeatureCollection' as const, features };
        const host = document.body.appendChild(document.createElement('div'));
        const load = () => map.loadCollection('shared', { collection, type: 'points' });
        if (first === 'map') load();
        const plot = new AutkPlot(host, {
            type: 'table', attributes: { axis: ['name'] }, events: [PlotEvent.CLICK],
            collection: { ...collection, features: [...features].reverse() },
        });
        try {
            if (first === 'plot') load();
            plot.events.on(PlotEvent.CLICK, ({ selection }) => map.setSelection('shared', selection));
            const east = Array.from(host.querySelectorAll('tr.autkMark')).find(row => row.textContent?.includes('East'));
            assert(east, 'The table must show the East feature');
            east!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
            assert(plot.selection.length === 1 && plot.selection[0] === Reflect.get(features[1], 'autkId'),
                'Clicking East must emit its session ID');
            const layer = map.layerManager.searchByLayerId('shared');
            assert(layer && 'highlightedIds' in layer && String(layer.highlightedIds) === '1', 'The second point must be selected');
        } finally {
            map.removeLayer('shared');
            plot.destroy();
            host.remove();
        }
    }));
}
