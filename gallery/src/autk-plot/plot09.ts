import { onExampleDispose, runExample } from '../example';
import { AutkMap, MapEvent } from '@urban-toolkit/autk-map';
import { AutkPlot, PlotEvent } from '@urban-toolkit/autk-plot';
import type { FeatureCollection } from 'geojson';

const LAYER = 'neighborhoods';

async function main(): Promise<void> {
    const collection: FeatureCollection = await fetch(`${import.meta.env.BASE_URL}data/mnt_neighs_proj.geojson`)
        .then(response => response.json());
    // The NYC 2020 NTA measurements retain EPSG:2263 units after geometry reprojection.
    const kmPerSurveyFoot = (1200 / 3937) / 1000;
    for (const { properties } of collection.features) {
        properties!.areaKm2 = properties!.shape_area * kmPerSurveyFoot ** 2;
        properties!.perimeterKm = properties!.shape_leng * kmPerSurveyFoot;
    }

    const map = new AutkMap(document.querySelector<HTMLCanvasElement>('canvas')!);
    onExampleDispose(() => map.destroy());
    await map.init();
    map.loadCollection(LAYER, { collection });
    map.updateRenderInfo(LAYER, { isClick: true, isHover: true });
    map.fitBounds();
    map.draw();

    const scatter = new AutkPlot(document.querySelector<HTMLElement>('#plotScatter')!, {
        type: 'scatterplot',
        collection,
        attributes: { axis: ['areaKm2', 'perimeterKm'] },
        labels: { title: ' ', axis: ['Area (km²)', 'Perimeter (km)'] },
        width: 'auto',
        height: 270,
        margins: { top: 20, right: 14, bottom: 44, left: 48 },
        preserveBrushOnResize: true,
        events: [PlotEvent.BRUSH, PlotEvent.HOVER],
    });
    onExampleDispose(() => scatter.destroy());

    const histogram = new AutkPlot(document.querySelector<HTMLElement>('#plotHistogram')!, {
        type: 'barchart',
        collection,
        attributes: { axis: ['areaKm2', '@transform'] },
        labels: { title: ' ', axis: ['Area (km²)', 'Neighborhoods'] },
        ticks: { x: { label: range => range.replace('-', '–') }, y: { count: 6 } },
        transform: { preset: 'binning-1d', options: { bins: 10 } },
        width: 'auto',
        height: 294,
        margins: { top: 16, right: 14, bottom: 78, left: 48 },
        style: { barPadding: 0.12 },
        events: [PlotEvent.CLICK, PlotEvent.HOVER],
    });
    onExampleDispose(() => histogram.destroy());

    map.events.on(MapEvent.CLICK, ({ kind, selection }) => {
        if (kind !== 'feature') return;
        scatter.setSelection(selection);
        histogram.setSelection(selection);
    });
    map.events.on(MapEvent.HOVER, ({ kind, selection, source }) => {
        if (kind !== 'feature') return;
        if (source !== 'pointer') return;
        scatter.setHover(selection);
        histogram.setHover(selection);
    });

    scatter.events.on(PlotEvent.BRUSH, ({ selection }) => {
        histogram.setSelection(selection);
        map.setSelection(LAYER, selection);
    });
    scatter.events.on(PlotEvent.HOVER, (event) => {
        map.setHover(LAYER, event.selection);
        histogram.setHover(event.selection);
    });

    histogram.events.on(PlotEvent.CLICK, ({ selection }) => {
        map.setSelection(LAYER, selection);
        scatter.setSelection(selection);
    });
    histogram.events.on(PlotEvent.HOVER, (event) => {
        map.setHover(LAYER, event.selection);
        scatter.setHover(event.selection);
    });
}
void runExample(main);
