import { onExampleDispose, runExample } from '../example';
import { AutkMap, MapEvent } from '@urban-toolkit/autk-map';
import { AutkPlot, PlotEvent } from '@urban-toolkit/autk-plot';
import type { FeatureCollection } from 'geojson';

const areaRange = (label: string) => label.replace('-', '–');

async function main(): Promise<void> {
    const collection: FeatureCollection = await fetch(`${import.meta.env.BASE_URL}data/mnt_neighs_proj.geojson`)
        .then(response => response.json());
    // NYC's 2020 NTA areas are in square US survey feet (EPSG:2263).
    const kmPerSurveyFoot = (1200 / 3937) / 1000;
    for (const { properties } of collection.features) {
        properties!.areaKm2 = properties!.shape_area * kmPerSurveyFoot ** 2;
    }

    const map = new AutkMap(document.querySelector<HTMLCanvasElement>('canvas')!);
    onExampleDispose(() => map.destroy());
    await map.init();
    map.loadCollection('neighborhoods', { collection });
    map.updateRenderInfo('neighborhoods', { isClick: true, isHover: true });
    map.fitBounds();
    map.draw();

    const body = document.querySelector<HTMLElement>('#plotBody')!;
    const plot = new AutkPlot(body, {
        type: 'barchart',
        collection,
        attributes: { axis: ['areaKm2', '@transform'] },
        transform: { preset: 'binning-1d' },
        labels: { title: ' ', axis: ['Area (km²)', 'Number of neighborhoods'] },
        ticks: { x: { label: areaRange }, y: { count: 6 } },
        width: 'auto',
        height: 480,
        margins: { top: 14, right: 10, bottom: 78, left: 48 },
        style: { barPadding: 0.12 },
        events: [PlotEvent.BRUSH_X, PlotEvent.HOVER],
    });
    onExampleDispose(() => plot.destroy());

    const note = document.querySelector<HTMLElement>('#plot .data-note')!;
    const hint = note.textContent;
    map.events.on(MapEvent.CLICK, ({ kind, selection }) => { if (kind === 'feature') plot.setSelection(selection); });
    map.events.on(MapEvent.HOVER, ({ kind, selection, source }) => {
        if (kind !== 'feature') return;
        if (source === 'pointer') plot.setHover(selection);
    });
    plot.events.on(PlotEvent.BRUSH_X, ({ selection }) => map.setSelection('neighborhoods', selection));
    plot.events.on(PlotEvent.HOVER, ({ selection, datum }) => {
        map.setHover('neighborhoods', selection);
        note.textContent = datum
            ? `${areaRange(datum.label)} km² · ${datum.count} ${datum.count === 1 ? 'neighborhood' : 'neighborhoods'}`
            : hint;
    });
}
void runExample(main);
