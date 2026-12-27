import { ColorMap, ColorMapDomainStrategy, ColorMapInterpolator } from '@urban-toolkit/autk-core';
import { AutkMap, MapEvent } from '@urban-toolkit/autk-map';
import { AutkPlot, PlotEvent } from '@urban-toolkit/autk-plot';
import type { FeatureCollection } from 'geojson';
import { onExampleDispose, runExample } from '../example';

async function main(): Promise<void> {
    const collection: FeatureCollection = await fetch(`${import.meta.env.BASE_URL}data/mnt_neighs_proj.geojson`)
        .then(response => response.json());
    // The source measurements use US survey feet and square US survey feet (EPSG:2263).
    const kmPerSurveyFoot = (1200 / 3937) / 1000;
    for (const { properties } of collection.features) {
        properties!.areaKm2 = properties!.shape_area * kmPerSurveyFoot ** 2;
        properties!.perimeterKm = properties!.shape_leng * kmPerSurveyFoot;
    }

    const map = new AutkMap(document.querySelector('canvas')!);
    onExampleDispose(() => map.destroy());
    await map.init();
    map.loadCollection('neighborhoods', { collection });
    map.updateRenderInfo('neighborhoods', { isClick: true, isHover: true });
    map.fitBounds();
    map.draw();

    // The busiest cell in this sample contains five neighborhoods. Empty cells stay white.
    const domain: [number, number] = [0, 5];
    const interpolator = ColorMapInterpolator.SEQ_REDS;
    const legend = document.querySelector<HTMLElement>('#matrix-scale')!;
    for (let count = 1; count <= domain[1]; count++) {
        const entry = document.createElement('span');
        entry.textContent = String(count);
        entry.style.setProperty('--cell-color', ColorMap.rgbToHex(ColorMap.getColor(count, interpolator, domain)));
        legend.append(entry);
    }

    const plot = new AutkPlot(document.querySelector<HTMLElement>('#plotBody')!, {
        type: 'heatmatrix',
        collection,
        attributes: { axis: ['areaKm2', 'perimeterKm'], color: '@transform' },
        labels: { title: ' ', axis: ['Area (km²)', 'Perimeter (km)'] },
        transform: { preset: 'binning-2d' },
        style: { colorMap: { interpolator, domainSpec: { type: ColorMapDomainStrategy.USER, params: domain } } },
        width: 'auto',
        height: 444,
        margins: { top: 6, right: 8, bottom: 78, left: 82 },
        events: [PlotEvent.CLICK, PlotEvent.HOVER],
    });
    onExampleDispose(() => plot.destroy());

    const count = document.querySelector<HTMLElement>('#matrix-count')!;
    const ranges = document.querySelector<HTMLElement>('#matrix-ranges')!;
    const hint = ranges.textContent;
    map.events.on(MapEvent.CLICK, ({ kind, selection }) => { if (kind === 'feature') plot.setSelection(selection); });
    map.events.on(MapEvent.HOVER, ({ kind, selection, source }) => {
        if (kind !== 'feature') return;
        if (source === 'pointer') plot.setHover(selection);
    });
    plot.events.on(PlotEvent.CLICK, ({ selection }) => map.setSelection('neighborhoods', selection));
    plot.events.on(PlotEvent.HOVER, ({ selection, datum }) => {
        map.setHover('neighborhoods', selection);
        count.textContent = datum ? `${datum.count} ${datum.count === 1 ? 'neighborhood' : 'neighborhoods'}` : '';
        ranges.textContent = datum
            ? `${datum.x.replace('-', '–')} km² · ${datum.y.replace('-', '–')} km`
            : hint;
    });
}
void runExample(main);
