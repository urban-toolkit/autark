import type { FeatureCollection } from 'geojson';
import { AutkPlot, PlotEvent } from '@urban-toolkit/autk-plot';
import { SCORE_FIELD, SKY_EXPOSURE_FIELD } from './compute';
import type { UrbaneLevel } from './config';

export class UrbanePlots {
    private table?: AutkPlot;
    private parallel?: AutkPlot;
    private chartResize?: ResizeObserver;

    public constructor(private readonly parallelHost: HTMLElement, private readonly tableHost: HTMLElement) {}

    public show(level: UrbaneLevel, datasets: string[], collection: FeatureCollection, onSelection: (ids: number[]) => void, dimensions: string[]): void {
        this.chartResize?.disconnect();
        this.parallel?.destroy();
        this.table?.destroy();
        const attributes = [...datasets.map(dataset => `sjoin.count.${dataset}`), SKY_EXPOSURE_FIELD, SCORE_FIELD];
        const labels = [...datasets.map(dataset => dataset.replace(/_/g, ' ')), 'Sky exposure', 'Score'];
        const names = new Map(attributes.map((field, i) => [field, labels[i]]));
        const rows: FeatureCollection = { ...collection, features: collection.features.map((feature, index) => ({
            ...feature, properties: { ...feature.properties, label: level === 'neighborhoods' ? feature.properties?.ntaname
                : feature.properties?.name || [feature.properties?.['addr:housenumber'], feature.properties?.['addr:street']].filter(Boolean).join(' ')
                    || `Building ${feature.properties?.building_id ?? index + 1}` },
        })) };
        this.table = new AutkPlot(this.tableHost, {
            type: 'table', collection: rows,
            attributes: { axis: ['label', SCORE_FIELD, ...attributes.filter(field => field !== SCORE_FIELD)] },
            labels: { axis: ['Place', 'Score', ...labels.slice(0, -1)], title: '' }, width: 'auto', events: [PlotEvent.CLICK],
        });
        this.table.events.on(PlotEvent.CLICK, ({ selection }) => {
            this.parallel?.setSelection(selection);
            onSelection(selection);
        });
        let chartHeight = 0;
        const drawParallel = () => {
            const height = this.parallelHost.clientHeight;
            if (height < 60 || height === chartHeight) return;
            chartHeight = height;
            const selection = this.table?.selection ?? [];
            this.parallel?.destroy();
            this.parallel = new AutkPlot(this.parallelHost, {
                type: 'parallel-coordinates', collection: rows,
                attributes: { axis: dimensions }, labels: { axis: dimensions.map(field => names.get(field) ?? field), title: '' },
                width: 'auto', height, margins: { top: 42, right: 38, bottom: 34, left: 38 }, events: [PlotEvent.BRUSH_Y],
            });
            this.parallel.setSelection(selection);
            this.parallel.events.on(PlotEvent.BRUSH_Y, ({ selection: ids }) => {
                this.table?.setSelection(ids);
                onSelection(ids);
            });
        };
        this.parallel = undefined;
        drawParallel();
        this.chartResize = new ResizeObserver(drawParallel);
        this.chartResize.observe(this.parallelHost);
    }

    public setSelection(ids: number[]): void {
        this.table?.setSelection(ids);
        this.parallel?.setSelection(ids);
    }
}
