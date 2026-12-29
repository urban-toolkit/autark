import { getFeatures, type AutkId } from '@urban-toolkit/autk-core';
import { onExampleDispose } from '../example';
import { AutkMap, MapEvent } from '@urban-toolkit/autk-map';
import { AutkPlot, PlotEvent } from '@urban-toolkit/autk-plot';
import type { FeatureCollection } from 'geojson';

const LAYER = 'neighborhoods';

export async function linkedCharts(canvas: HTMLCanvasElement, points: HTMLElement, bars: HTMLElement, reading?: HTMLElement) {
    const collection: FeatureCollection = await fetch(`${import.meta.env.BASE_URL}data/mnt_neighs_proj.geojson`)
        .then(response => response.json());
    // The NYC 2020 NTA measurements retain EPSG:2263 units after geometry reprojection.
    const kmPerSurveyFoot = (1200 / 3937) / 1000;
    for (const { properties } of collection.features) {
        properties!.areaKm2 = properties!.shape_area * kmPerSurveyFoot ** 2;
        properties!.perimeterKm = properties!.shape_leng * kmPerSurveyFoot;
    }

    const map = new AutkMap(canvas, reading ? { pickOn: 'both', showUi: false, touchOrbit: 'twist' } : {});
    onExampleDispose(() => map.destroy());
    await map.init();
    map.loadCollection(LAYER, { collection });
    map.updateRenderInfo(LAYER, { isClick: true, isHover: true });
    map.fitBounds();
    map.draw();

    const scatter = new AutkPlot(points, {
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

    const histogram = new AutkPlot(bars, {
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

    function report(ids: readonly AutkId[]) {
        if (!reading) return;
        const features = getFeatures(collection, ids);
        const area = features.reduce((total, f) => total + f.properties!.areaKm2, 0);
        reading.textContent = features.length
            ? (features.length === 1 ? features[0].properties!.ntaname : features.length + ' neighborhoods') + ' · ' + area.toFixed(2) + ' km²'
            : collection.features.length + ' Manhattan neighborhoods';
    }
    report([]);
    map.events.on(MapEvent.CLICK, ({ kind, selection }) => {
        if (kind !== 'feature') return;
        report(selection);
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
        report(selection);
        histogram.setSelection(selection);
        map.setSelection(LAYER, selection);
    });
    scatter.events.on(PlotEvent.HOVER, (event) => {
        map.setHover(LAYER, event.selection);
        histogram.setHover(event.selection);
    });

    histogram.events.on(PlotEvent.CLICK, ({ selection }) => {
        map.setSelection(LAYER, selection);
        report(selection);
        scatter.setSelection(selection);
    });
    histogram.events.on(PlotEvent.HOVER, (event) => {
        map.setHover(LAYER, event.selection);
        scatter.setHover(event.selection);
    });
    return map;
}
