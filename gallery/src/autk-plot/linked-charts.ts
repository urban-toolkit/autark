import { getFeatures, type AutkId } from '@urban-toolkit/autk-core';
import { onExampleDispose } from '../example';
import { AutkMap, MapEvent } from '@urban-toolkit/autk-map';
import { AutkPlot, PlotEvent, type BrushExtent } from '@urban-toolkit/autk-plot';
import type { FeatureCollection } from 'geojson';

const LAYER = 'neighborhoods';

export async function linkedCharts(canvas: HTMLCanvasElement, points: HTMLElement, bars: HTMLElement, reading?: HTMLElement, fitHeight = false) {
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

    let brush: BrushExtent | null = null;
    function drawScatter(height: number) {
        const scatter = new AutkPlot(points, {
            type: 'scatterplot',
            collection,
            attributes: { axis: ['areaKm2', 'perimeterKm'] },
            labels: { title: ' ', axis: ['Area (km²)', 'Perimeter (km)'] },
            width: 'auto',
            height,
            margins: { top: 20, right: 14, bottom: 44, left: 48 },
            preserveBrushOnResize: true,
            events: [PlotEvent.BRUSH, PlotEvent.HOVER],
        });
        scatter.events.on(PlotEvent.BRUSH, ({ selection, extent }) => {
            brush = extent?.normalized ? { pixels: {}, normalized: extent.normalized } : null;
            report(selection);
            histogram.setSelection(selection);
            map.setSelection(LAYER, selection);
        });
        scatter.events.on(PlotEvent.HOVER, (event) => {
            map.setHover(LAYER, event.selection);
            histogram.setHover(event.selection);
        });
        return scatter;
    }

    // Only narrow panels need room for the ten angled range labels.
    const bottomMargin = () => fitHeight && bars.clientWidth >= 650 ? 44 : 78;
    let histogramBottom = bottomMargin();
    function drawHistogram(height: number) {
        const histogram = new AutkPlot(bars, {
            type: 'barchart',
            collection,
            attributes: { axis: ['areaKm2', '@transform'] },
            labels: { title: ' ', axis: ['Area (km²)', 'Neighborhoods'] },
            ticks: { x: { label: range => range.replace('-', '–') }, y: { count: 6 } },
            transform: { preset: 'binning-1d', options: { bins: 10 } },
            width: 'auto',
            height,
            margins: { top: 16, right: 14, bottom: histogramBottom, left: 48 },
            style: { barPadding: 0.12 },
            events: [PlotEvent.CLICK, PlotEvent.HOVER],
        });
        histogram.events.on(PlotEvent.CLICK, ({ selection }) => {
            map.setSelection(LAYER, selection);
            report(selection);
            brush = null;
            scatter.setSelection(selection);
        });
        histogram.events.on(PlotEvent.HOVER, (event) => {
            map.setHover(LAYER, event.selection);
            scatter.setHover(event.selection);
        });
        return histogram;
    }

    let scatterHeight = (fitHeight && points.clientHeight) || 270;
    let histogramHeight = (fitHeight && bars.clientHeight) || 294;
    let scatter = drawScatter(scatterHeight);
    let histogram = drawHistogram(histogramHeight);
    // Plot tracks width automatically. Replay the normalized brush when a tab changes height.
    if (fitHeight) {
        let frame = 0;
        function resize() {
            frame = 0;
            if (points.clientHeight && points.clientHeight !== scatterHeight) {
                const selection = scatter.selection;
                scatterHeight = points.clientHeight;
                scatter.destroy();
                scatter = drawScatter(scatterHeight);
                if (brush) scatter.setBrushExtent(brush, { selection });
                else scatter.setSelection(selection);
            }
            if (bars.clientHeight && (bars.clientHeight !== histogramHeight || bottomMargin() !== histogramBottom)) {
                const selection = histogram.selection;
                histogramHeight = bars.clientHeight;
                histogramBottom = bottomMargin();
                histogram.destroy();
                histogram = drawHistogram(histogramHeight);
                histogram.setSelection(selection);
            }
        }
        const observer = new ResizeObserver(() => {
            if (!frame) frame = requestAnimationFrame(resize);
        });
        observer.observe(points);
        observer.observe(bars);
        onExampleDispose(() => { observer.disconnect(); cancelAnimationFrame(frame); });
    }
    onExampleDispose(() => { scatter.destroy(); histogram.destroy(); });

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
        brush = null;
        scatter.setSelection(selection);
        histogram.setSelection(selection);
    });
    map.events.on(MapEvent.HOVER, ({ kind, selection, source }) => {
        if (kind !== 'feature') return;
        if (source !== 'pointer') return;
        scatter.setHover(selection);
        histogram.setHover(selection);
    });
    return map;
}
