import { onExampleDispose, runExample } from '../example';
import { AutkMap, MapEvent } from '@urban-toolkit/autk-map';
import { AutkPlot, PlotEvent } from '@urban-toolkit/autk-plot';
import type { FeatureCollection } from 'geojson';

async function main(): Promise<void> {
    const collection: FeatureCollection = await fetch(`${import.meta.env.BASE_URL}data/mnt_neighs_proj.geojson`)
        .then(response => response.json());
    // NYC's EPSG:2263 attributes retain US survey feet and square US survey feet.
    const kmPerSurveyFoot = (1200 / 3937) / 1000;
    for (const { properties } of collection.features) {
        properties!.areaKm2 = properties!.shape_area * kmPerSurveyFoot ** 2;
        properties!.perimeterKm = properties!.shape_leng * kmPerSurveyFoot;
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
        type: 'table',
        collection,
        attributes: { axis: ['ntaname', 'areaKm2', 'perimeterKm'] },
        labels: { axis: ['Neighborhood', 'Area (km²)', 'Perimeter (km)'] },
        style: { columnFormats: { areaKm2: '.2f', perimeterKm: '.2f' } },
        transform: { preset: 'sort', options: { direction: 'asc' } },
        width: 'auto',
        events: [PlotEvent.CLICK, PlotEvent.HOVER],
    });
    onExampleDispose(() => plot.destroy());

    map.events.on(MapEvent.CLICK, ({ kind, selection }) => { if (kind === 'feature') plot.setSelection(selection); });
    map.events.on(MapEvent.HOVER, ({ kind, selection, source }) => {
        if (kind !== 'feature') return;
        if (source === 'pointer') plot.setHover(selection);
    });
    plot.events.on(PlotEvent.CLICK, ({ selection }) => map.setSelection('neighborhoods', selection));
    plot.events.on(PlotEvent.HOVER, ({ selection }) => map.setHover('neighborhoods', selection));
}
void runExample(main);
