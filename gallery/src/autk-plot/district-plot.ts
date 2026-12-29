import { onExampleDispose } from '../example';
import { AutkMap, MapEvent } from '@urban-toolkit/autk-map';
import { AutkPlot, PlotEvent } from '@urban-toolkit/autk-plot';
import type { FeatureCollection } from 'geojson';

export async function districtPlot(inspect?: (code: string) => void) {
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
    const note = document.querySelector<HTMLElement>('#district-details')!;
    const hint = note.textContent;
    const upperArea = Math.ceil(Math.max(...collection.features.map(f => f.properties!.areaKm2)));

    function drawBoxes(height: number): AutkPlot {
        const plot = new AutkPlot(body, {
            type: 'boxplot',
            collection,
            attributes: { axis: ['cdta2020', 'areaKm2', '@transform'] },
            labels: { title: ' ', axis: ['District (CDTA)', 'Area (km²)'] },
            transform: { preset: 'box-stats' },
            scales: { y: { domain: [0, upperArea] } },
            width: 'auto',
            height,
            margins: { top: 24, right: 10, bottom: 66, left: 46 },
            events: [PlotEvent.CLICK, PlotEvent.HOVER],
        });
        plot.events.on(PlotEvent.CLICK, ({ selection, datum }) => {
            map.setSelection('neighborhoods', selection);
            if (datum) inspect?.(datum.category);
        });
        plot.events.on(PlotEvent.HOVER, ({ selection, datum }) => {
            map.setHover('neighborhoods', selection);
            note.textContent = datum
                ? `${datum.category} · ${datum.count} ${datum.count === 1 ? 'neighborhood' : 'neighborhoods'} · Median ${datum.median.toFixed(2)} km²`
                : hint;
        });
        return plot;
    }

    // Plot tracks width automatically. Match the height of the shared map and chart row.
    let height = body.clientHeight;
    let plot = drawBoxes(height);
    let frame = 0;
    function resize(): void {
        if (body.clientHeight === height) return;
        height = body.clientHeight;
        const selection = plot.selection;
        map.setHover('neighborhoods', []);
        plot.destroy();
        plot = drawBoxes(height);
        plot.setSelection(selection);
        note.textContent = hint;
    }
    const observer = new ResizeObserver(() => {
        cancelAnimationFrame(frame);
        if (body.clientHeight !== height) frame = requestAnimationFrame(resize);
    });
    observer.observe(body);
    onExampleDispose(() => {
        observer.disconnect();
        cancelAnimationFrame(frame);
        plot.destroy();
    });

    map.events.on(MapEvent.CLICK, ({ kind, selection }) => { if (kind === 'feature') plot.setSelection(selection); });
    map.events.on(MapEvent.HOVER, ({ kind, selection, source }) => {
        if (kind !== 'feature') return;
        if (source === 'pointer') plot.setHover(selection);
    });
    return { collection, highlight(ids: import('@urban-toolkit/autk-core').AutkId[]) {
        plot.setSelection(ids);
        map.setSelection('neighborhoods', ids);
    } };
}
