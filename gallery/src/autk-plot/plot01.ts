import { getFeatures, type AutkId } from '@urban-toolkit/autk-core';
import { AutkMap, MapEvent } from '@urban-toolkit/autk-map';
import { AutkPlot, PlotEvent } from '@urban-toolkit/autk-plot';
import type { FeatureCollection } from 'geojson';
import { onExampleDispose, runExample } from '../example';

async function main(): Promise<void> {
    const collection: FeatureCollection = await fetch(`${import.meta.env.BASE_URL}data/mnt_neighs_proj.geojson`)
        .then(response => response.json());
    const total = collection.features.reduce((sum, { properties }) => sum + properties!.shape_area, 0);
    for (const { properties } of collection.features) {
        properties!.areaShare = 100 * properties!.shape_area / total;
    }

    const map = new AutkMap(document.querySelector('canvas')!, { pickOn: 'click' });
    onExampleDispose(() => map.destroy());
    await map.init();
    map.loadCollection('neighborhoods', { collection });
    map.updateRenderInfo('neighborhoods', { isClick: true, isHover: true });
    map.fitBounds();
    map.draw();

    const plot = new AutkPlot(document.querySelector<HTMLElement>('#plotBody')!, {
        type: 'barchart',
        collection,
        attributes: { axis: ['cdta2020', '@transform'] },
        transform: { preset: 'binning-1d', options: { reducer: 'sum', value: 'areaShare' } },
        labels: { title: ' ', axis: ['Manhattan district (CDTA)', 'Area share (%)'] },
        ticks: { x: { label: key => key.slice(2) }, y: { count: 6 } },
        width: 'auto',
        height: 480,
        margins: { top: 14, right: 8, bottom: 48, left: 48 },
        style: { barPadding: 0.18 },
        events: [PlotEvent.CLICK, PlotEvent.HOVER],
    });
    onExampleDispose(() => plot.destroy());

    const note = document.querySelector<HTMLElement>('#plot .data-note')!;
    const hint = note.textContent;
    function describe(ids: readonly AutkId[], district: boolean): void {
        const features = getFeatures(collection, ids);
        const properties = features[0]?.properties;
        if (!properties) {
            note.textContent = hint;
            return;
        }
        const name = district ? properties.cdtaname.split(' (')[0] : properties.ntaname;
        const share = features.reduce((sum, feature) => sum + feature.properties!.areaShare, 0);
        note.textContent = `${name} · ${share.toFixed(1)}%`;
    }

    map.events.on(MapEvent.CLICK, ({ kind, selection }) => { if (kind === 'feature') plot.setSelection(selection); });
    map.events.on(MapEvent.HOVER, ({ kind, selection, source }) => {
        if (kind !== 'feature') return;
        if (source !== 'pointer') return;
        plot.setHover(selection);
        describe(selection, false);
    });
    plot.events.on(PlotEvent.CLICK, ({ selection }) => map.setSelection('neighborhoods', selection));
    plot.events.on(PlotEvent.HOVER, ({ selection }) => {
        map.setHover('neighborhoods', selection);
        describe(selection, true);
    });
}
void runExample(main);
