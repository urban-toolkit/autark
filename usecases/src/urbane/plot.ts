import type { FeatureCollection } from 'geojson';
import { AutkPlot, PlotEvent } from '@urban-toolkit/autk-plot';
import { SCORE_FIELD, SKY_EXPOSURE_FIELD } from './compute';
import type { UrbaneLevel } from './config';
import type { CsvIndicator } from './csv-indicators';

export class UrbanePlots {
    private table?: AutkPlot;
    private parallel?: AutkPlot;
    private chartResize?: ResizeObserver;
    private color = SCORE_FIELD;
    private redrawParallel?: () => void;

    public setColor(column: string): void {
        if (this.color === column) return;
        this.color = column;
        this.redrawParallel?.();
    }

    public constructor(private readonly parallelHost: HTMLElement, private readonly tableHost: HTMLElement) {}

    public show(level: UrbaneLevel, datasets: string[], collection: FeatureCollection, onSelection: (ids: number[]) => void, dimensions: string[], color: string, onColor: (column: string) => void, indicators: readonly CsvIndicator[] = []): void {
        this.color = color;
        this.chartResize?.disconnect();
        this.parallel?.destroy();
        this.table?.destroy();
        const attributes = [...datasets.map(dataset => `sjoin.count.${dataset}`), SKY_EXPOSURE_FIELD, ...indicators.map(indicator => `csv.${indicator.id}`), SCORE_FIELD];
        const labels = [...datasets.map(dataset => dataset.replace(/_/g, ' ')), 'Sky exposure', ...indicators.map(indicator => indicator.label), 'Score'];
        const names = new Map(attributes.map((field, i) => [field, labels[i]]));
        const rows: FeatureCollection = { ...collection, features: collection.features.map((feature, index) => ({
            ...feature, properties: { ...feature.properties, label: level === 'neighborhoods' ? feature.properties?.ntaname
                : feature.properties?.name || [feature.properties?.['addr:housenumber'], feature.properties?.['addr:street']].filter(Boolean).join(' ')
                    || `Building ${feature.properties?.building_id ?? index + 1}` },
        })) };
        const tableRows: FeatureCollection = { ...rows, features: rows.features.map(feature => ({
            ...feature, properties: { ...feature.properties, csv: Object.fromEntries(indicators.map(indicator => [
                indicator.id, feature.properties?.csv?.[indicator.id] ?? 'No data',
            ])) },
        })) };
        this.table = new AutkPlot(this.tableHost, {
            type: 'table', collection: tableRows,
            attributes: { axis: ['label', SCORE_FIELD, ...attributes.filter(field => field !== SCORE_FIELD)] },
            labels: { axis: ['Place', 'Score', ...labels.slice(0, -1)], title: '' }, width: 'auto', events: [PlotEvent.CLICK],
        });
        this.table.events.on(PlotEvent.CLICK, ({ selection }) => {
            this.parallel?.setSelection(selection);
            onSelection(this.table!.getFeatureIndex().positionsOf(selection));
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
                attributes: { axis: dimensions, color: this.color === 'none' ? undefined : this.color }, labels: { axis: dimensions.map(field => names.get(field) ?? field), title: ' ' },
                width: 'auto', height, margins: { top: 32, right: 32, bottom: 26, left: 32 }, events: [PlotEvent.BRUSH_Y],
            });
            this.parallel.setSelection(selection);
            this.parallelHost.querySelectorAll<SVGTextElement>('.autkAxisLabels text.axis-label').forEach(label => {
                label.addEventListener('click', () => {
                    const field = (label as SVGTextElement & { __data__: string }).__data__;
                    this.color = this.color === field ? 'none' : field;
                    onColor(this.color);
                });
            });
            this.parallel.events.on(PlotEvent.BRUSH_Y, ({ selection: ids }) => {
                this.table?.setSelection(ids);
                onSelection(this.parallel!.getFeatureIndex().positionsOf(ids));
            });
        };
        this.redrawParallel = () => { chartHeight = 0; drawParallel(); };
        this.parallel = undefined;
        drawParallel();
        this.chartResize = new ResizeObserver(drawParallel);
        this.chartResize.observe(this.parallelHost);
    }

    public setSelection(ids: number[]): void {
        this.table?.setSelection(this.table.getFeatureIndex().idsAt(ids));
        this.parallel?.setSelection(this.parallel.getFeatureIndex().idsAt(ids));
    }
}
