import { indexFeatures, resolveCollectionBounds, type AutkId } from '@urban-toolkit/autk-core';
import { MapEvent, type AutkMap } from '@urban-toolkit/autk-map';
import { AutkPlot, PlotEvent, type UnifiedPlotConfig } from '@urban-toolkit/autk-plot';
import { choice, choices } from '@urban-toolkit/autk-ui';
import { button, grid, panel, row, segmented, stack, toolbar } from '@urban-toolkit/autk-ui/dom';
import '@urban-toolkit/autk-ui/styles.css';
import type { FeatureCollection, Geometry } from 'geojson';

export type Neighborhoods = FeatureCollection<Geometry | null, {
    ntaname: string;
    nta2020: string;
    compactness?: number;
    shape_area: number;
    shape_leng: number;
    areaKm2?: number;
    perimeterKm?: number;
}>;

export function mountTouchCharts(host: HTMLElement, collection: Neighborhoods, map?: AutkMap) {
    // NYC's NTA measurements retain EPSG:2263 units after geometry reprojection.
    const kmPerSurveyFoot = (1200 / 3937) / 1000;
    for (const { properties } of collection.features) {
        properties.compactness = 4 * Math.PI * properties.shape_area / properties.shape_leng ** 2;
        properties.areaKm2 = properties.shape_area * kmPerSurveyFoot ** 2;
        properties.perimeterKm = properties.shape_leng * kmPerSurveyFoot;
    }
    const index = indexFeatures(collection);
    const plots: AutkPlot[] = [];
    const view = choices({ mode: choice(['scroll', 'brush'], 'scroll') });
    const mode = segmented(view, 'mode', {
        label: 'Touch mode',
        text: value => value === 'brush' ? 'Brush' : 'Scroll',
    });
    const selected = document.createElement('output');
    const count = document.createElement('strong');
    const score = document.createElement('span');
    const detail = host.querySelector('#shape-detail');
    selected.append(count, ' ', score);
    selected.setAttribute('aria-live', 'polite');

    const features = [...index.values()];
    const downtown = features.find(f => f.properties.nta2020 === 'MN0101');
    const eastVillage = features.find(f => f.properties.nta2020 === 'MN0303');
    const pair = downtown && eastVillage ? [downtown.autkId, eastVillage.autkId] : [];
    const layer = 'Manhattan neighborhoods';
    function fit(ids: AutkId[]) {
        if (!map) return;
        const bounds = resolveCollectionBounds({ type: 'FeatureCollection', features: ids.map(id => index.get(id)!) });
        if (bounds) map.fitBounds([bounds.minLon, bounds.minLat, bounds.maxLon, bounds.maxLat]);
    }
    const fitAll = button({ label: 'Fit all', onClick: () => map?.fitBounds() });
    const fitSelection = button({ label: 'Fit selection', onClick: () => fit(plots[0].selection) });
    const mapPanel = host.querySelector<HTMLElement>('[aria-label="Manhattan neighborhoods"]');
    const framing = row([fitAll, fitSelection]);
    mapPanel?.querySelector('.autk-panel-header')?.append(framing.element);

    function select(ids: AutkId[], source?: AutkPlot | AutkMap) {
        const next = new Set(ids);
        for (const plot of plots) {
            if (plot === source) continue;
            // A canceled brush sends the previous IDs. Replaying them would erase a peer's rectangle.
            const current = plot.selection;
            if (source && current.length === next.size && current.every(id => next.has(id))) continue;
            plot.setSelection(ids);
        }
        fitSelection.element.disabled = !ids.length;
        const sample = ids.length ? ids.map(id => index.get(id)!) : features;
        const mean = sample.reduce((sum, f) => sum + f.properties.compactness!, 0) / sample.length;
        count.textContent = `${ids.length} of ${index.size} selected`;
        score.textContent = `${sample.length === 1 ? 'Compactness' : 'Mean compactness'} ${mean.toFixed(2)}`;
        if (detail) {
            const first = sample[0].properties;
            if (sample.length === 1) {
                detail.textContent = `${first.ntaname} · ${first.areaKm2!.toFixed(2)} km² · ${first.perimeterKm!.toFixed(2)} km perimeter`;
            } else if (downtown && eastVillage && ids.length === 2 && pair.every(id => next.has(id))) {
                detail.textContent = `Perimeter · Downtown ${downtown.properties.perimeterKm!.toFixed(2)} km · East Village ${eastVillage.properties.perimeterKm!.toFixed(2)} km`;
            } else {
                const lengths = sample.map(f => f.properties.perimeterKm!);
                const areas = sample.map(f => f.properties.areaKm2!);
                const range = (values: number[]) => `${Math.min(...values).toFixed(2)}–${Math.max(...values).toFixed(2)}`;
                detail.textContent = `Area ${range(areas)} km² · Perimeter ${range(lengths)} km`;
            }
        }
        map?.setSelection(layer, ids);
    }

    const compare = button({ label: 'Compare', onClick: () => select(pair) });
    const clear = button({ label: 'Clear', onClick: () => select([]) });
    const controls = toolbar({ label: 'Linked charts', items: [mode, compare, clear, selected] });
    const charts = [
        panel({ title: 'Area and perimeter', fitContent: true }),
        panel({ title: 'Neighborhoods by area', fitContent: true }),
        panel({ title: 'How compact is each shape?', fitContent: true }),
    ];
    const views = grid({ columns: 2, collapseBelow: 720, children: mapPanel ? [mapPanel, ...charts] : charts });
    const content = stack([controls, views]);
    host.append(content.element);

    function chart(target: HTMLElement, config: Omit<UnifiedPlotConfig, 'collection'>,
                   brush: PlotEvent.BRUSH | PlotEvent.BRUSH_X | PlotEvent.BRUSH_Y) {
        const plot = new AutkPlot(target, {
            ...config, collection, width: 'auto', height: 320,
            labels: { ...config.labels, title: '' },
            margins: config.margins ?? { left: 48, right: 18, top: 18, bottom: 48 },
            touchMode: view.value.mode, preserveBrushOnResize: 'data',
            events: [brush, PlotEvent.CLICK, PlotEvent.HOVER],
        });
        plots.push(plot);
        plot.events.on(brush, event => {
            if (event.phase !== 'end') return;
            const { extent, selection } = event;
            const { x, y } = extent?.data ?? {};
            // A circle can touch the rectangle while its measurements lie outside the query.
            if (brush === PlotEvent.BRUSH && extent && x?.kind === 'numeric' && y?.kind === 'numeric') {
                const ids = selection.filter(id => {
                    const { areaKm2, perimeterKm } = index.get(id)!.properties;
                    return areaKm2! >= x.domain[0] && areaKm2! <= x.domain[1]
                        && perimeterKm! >= y.domain[0] && perimeterKm! <= y.domain[1];
                });
                if (ids.length !== selection.length) plot.setBrushExtent(extent, { selection: ids });
                select(ids, plot);
            } else {
                select(selection, plot);
            }
        });
        plot.events.on(PlotEvent.CLICK, event => select(event.selection, plot));
    }

    chart(charts[0].body, {
        type: 'scatterplot', attributes: { axis: ['areaKm2', 'perimeterKm'] },
        labels: { axis: ['Area (km²)', 'Perimeter (km)'] },
        scales: { x: { domain: [0, 4] }, y: { domain: [0, 16] } },
        ticks: { x: { count: 4 }, y: { count: 8 } },
    }, PlotEvent.BRUSH);
    chart(charts[1].body, {
        type: 'barchart', attributes: { axis: ['areaKm2', '@transform'] },
        transform: { preset: 'binning-1d' },
        labels: { axis: ['Area (km²)', 'Neighborhoods'] },
        ticks: { x: { label: value => value.replace('-', '–') }, y: { count: 6 } },
        margins: { left: 48, right: 12, top: 18, bottom: 78 },
        style: { barPadding: 0.12 },
    }, PlotEvent.BRUSH_X);
    chart(charts[2].body, {
        type: 'parallel-coordinates', attributes: { axis: ['areaKm2', 'perimeterKm', 'compactness'] },
        labels: { axis: ['Area (km²)', 'Perimeter (km)', 'Compactness'] },
        margins: { left: 34, right: 48, top: 38, bottom: 20 },
    }, PlotEvent.BRUSH_Y);

    if (map) {
        map.loadCollection(layer, { collection });
        map.updateRenderInfo(layer, {
            isClick: true, showBorders: true, color: { r: 201, g: 217, b: 225, alpha: 1 },
            strokeColor: { r: 255, g: 255, b: 255, alpha: 1 },
        });
        map.style.setHighlightColor('#287bc2');
        map.events.on(MapEvent.CLICK, ({ kind, hit }) => {
            if (kind === 'feature') select(hit === null ? [] : [hit], map);
        });
        map.draw();
    }
    select(pair);
    fit(pair);
    const stop = view.onChange(({ mode }) => plots.forEach(plot => plot.setTouchMode(mode)));
    return () => {
        stop();
        plots.forEach(plot => plot.destroy());
        charts.forEach(chart => chart.dispose());
        views.dispose();
        framing.dispose();
        controls.dispose();
        mode.dispose();
        clear.dispose();
        compare.dispose();
        fitAll.dispose();
        fitSelection.dispose();
        framing.element.remove();
        if (mapPanel) host.append(mapPanel);
        content.element.remove();
    };
}
