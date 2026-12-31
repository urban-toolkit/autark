import { indexFeatures, type AutkId } from '@urban-toolkit/autk-core';
import { onExampleDispose } from '../example';
import { AutkMap, MapEvent } from '@urban-toolkit/autk-map';
import { AutkPlot, PlotEvent } from '@urban-toolkit/autk-plot';
import type { FeatureCollection } from 'geojson';

export async function neighborhoodPlot(menu = false) {
    const collection: FeatureCollection = await fetch(`${import.meta.env.BASE_URL}data/mnt_neighs_proj.geojson`)
        .then(response => response.json());
    // The NYC 2020 NTA measurements retain EPSG:2263 units after geometry reprojection.
    const kmPerSurveyFoot = (1200 / 3937) / 1000;
    for (const { properties } of collection.features) {
        properties!.areaKm2 = properties!.shape_area * kmPerSurveyFoot ** 2;
        properties!.perimeterKm = properties!.shape_leng * kmPerSurveyFoot;
    }

    const neighborhoods = indexFeatures(collection);
    const name = document.querySelector<HTMLElement>('#neighborhood-name');
    const measures = document.querySelector<HTMLElement>('#neighborhood-measures')!;
    const hint = measures.textContent;
    function describe([id]: readonly AutkId[]): void {
        const p = neighborhoods.get(id)?.properties;
        if (name) name.textContent = p?.ntaname ?? '';
        measures.textContent = p ? `${p.areaKm2.toFixed(2)} km² · ${p.perimeterKm.toFixed(2)} km` : hint;
    }

    const map = new AutkMap(document.querySelector<HTMLCanvasElement>('canvas')!, menu ? { showUi: { menu: true }, pickOn: 'both' } : {});
    onExampleDispose(() => map.destroy());
    await map.init();
    map.loadCollection('neighborhoods', { collection });
    map.updateRenderInfo('neighborhoods', { isClick: true, isHover: true });
    map.fitBounds();
    map.draw();

    const body = document.querySelector<HTMLElement>('#plotBody')!;
    const plot = new AutkPlot(body, {
        type: 'scatterplot',
        collection,
        attributes: { axis: ['areaKm2', 'perimeterKm'] },
        labels: { title: ' ', axis: ['Area (km²)', 'Perimeter (km)'] },
        width: 'auto',
        height: 480, preserveBrushOnResize: true,
        margins: { top: 14, right: 16, bottom: 48, left: 48 },
        events: [PlotEvent.BRUSH, PlotEvent.HOVER],
    });
    onExampleDispose(() => plot.destroy());

    map.events.on(MapEvent.HOVER, ({ kind, selection, source }) => {
        if (kind !== 'feature') return;
        if (source !== 'pointer') return;
        plot.setHover(selection);
        describe(selection);
    });
    plot.events.on(PlotEvent.HOVER, ({ selection }) => {
        map.setHover('neighborhoods', selection);
        describe(selection);
    });
    return { map, plot, collection };
}
