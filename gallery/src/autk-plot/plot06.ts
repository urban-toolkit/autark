import { indexFeatures, type AutkId } from '@urban-toolkit/autk-core';
import { onExampleDispose, runExample } from '../example';
import { AutkMap, MapEvent } from '@urban-toolkit/autk-map';
import { AutkPlot, PlotEvent } from '@urban-toolkit/autk-plot';
import type { FeatureCollection } from 'geojson';

async function main(): Promise<void> {
    const collection: FeatureCollection = await fetch(`${import.meta.env.BASE_URL}data/mnt_neighs_proj.geojson`)
        .then(response => response.json());
    // The NYC 2020 NTA measurements retain EPSG:2263 units after geometry reprojection.
    const kmPerSurveyFoot = (1200 / 3937) / 1000;
    for (const { properties } of collection.features) {
        properties!.areaKm2 = properties!.shape_area * kmPerSurveyFoot ** 2;
        properties!.perimeterKm = properties!.shape_leng * kmPerSurveyFoot;
    }

    const neighborhoods = indexFeatures(collection);
    const name = document.querySelector<HTMLElement>('#neighborhood-name')!;
    const measures = document.querySelector<HTMLElement>('#neighborhood-measures')!;
    const hint = measures.textContent;
    function describe([id]: readonly AutkId[]): void {
        const p = neighborhoods.get(id)?.properties;
        name.textContent = p?.ntaname ?? '';
        measures.textContent = p ? `${p.areaKm2.toFixed(2)} km² · ${p.perimeterKm.toFixed(2)} km · ${p.cdta2020}` : hint;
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
        type: 'parallel-coordinates',
        collection,
        attributes: { axis: ['areaKm2', 'perimeterKm', 'cdta2020'] },
        labels: { title: ' ', axis: ['Area (km²)', 'Perimeter (km)', 'District (CDTA)'] },
        width: 'auto',
        height: 480,
        margins: { top: 38, right: 46, bottom: 20, left: 34 },
        preserveBrushOnResize: true,
        events: [PlotEvent.BRUSH_Y, PlotEvent.HOVER],
    });
    onExampleDispose(() => plot.destroy());

    map.events.on(MapEvent.CLICK, ({ kind, selection }) => { if (kind === 'feature') plot.setSelection(selection); });
    map.events.on(MapEvent.HOVER, ({ kind, selection, source }) => {
        if (kind !== 'feature') return;
        if (source !== 'pointer') return;
        plot.setHover(selection);
        describe(selection);
    });
    plot.events.on(PlotEvent.BRUSH_Y, ({ selection }) => map.setSelection('neighborhoods', selection));
    plot.events.on(PlotEvent.HOVER, ({ selection }) => {
        map.setHover('neighborhoods', selection);
        describe(selection);
    });
}
void runExample(main);
