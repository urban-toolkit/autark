import type { FeatureCollection } from 'geojson';
import { ensureAutkIds, type AutkId, type ColorMapConfig } from '@urban-toolkit/autk-core';
import { AutkPlot, PlotEvent } from '@urban-toolkit/autk-plot';
import { SCORE_FIELD, indicatorFields, type UrbaneLevel } from './config';
import type { CsvIndicator } from './data';

export class UrbanePlots {
  private rows!: FeatureCollection;
  private table?: AutkPlot;
  private parallel?: AutkPlot;
  private chartResize?: ResizeObserver;
  private color = SCORE_FIELD;
  private colorMap?: ColorMapConfig;

  public setColor(column: string): void {
    if (this.color === column) return;
    this.color = column;
    this.parallel?.updateStyle({ colorAttribute: column === 'none' ? null : column });
  }

  // Retain the scale if the comparison panel changes height and needs a new chart.
  public setColorMap(colorMap: ColorMapConfig): void {
    this.colorMap = colorMap;
    this.parallel?.updateStyle({ colorMap });
  }

  public constructor(
    private readonly parallelHost: HTMLElement,
    private readonly tableHost: HTMLElement,
  ) {}

  private prepareRows(
    level: UrbaneLevel,
    collection: FeatureCollection,
    indicators: readonly CsvIndicator[],
  ): FeatureCollection {
    ensureAutkIds(collection);
    // Both charts keep the original feature IDs. Only the table substitutes text for missing values.
    this.rows = {
      ...collection,
      features: collection.features.map((feature, index) => ({
        ...feature,
        properties: {
          ...feature.properties,
          label:
            level === 'neighborhoods'
              ? feature.properties?.ntaname
              : feature.properties?.name ||
                [feature.properties?.['addr:housenumber'], feature.properties?.['addr:street']]
                  .filter(Boolean)
                  .join(' ') ||
                `Building ${feature.properties?.building_id ?? index + 1}`,
        },
      })),
    };
    return {
      ...this.rows,
      features: this.rows.features.map((feature) => ({
        ...feature,
        properties: {
          ...feature.properties,
          csv: Object.fromEntries(
            indicators.map((indicator) => [indicator.id, feature.properties?.csv?.[indicator.id] ?? 'No data']),
          ),
        },
      })),
    };
  }

  // A score change preserves the chart definitions, sort order and selection.
  public updateScores(level: UrbaneLevel, collection: FeatureCollection, indicators: readonly CsvIndicator[]): void {
    const tableRows = this.prepareRows(level, collection, indicators);
    this.table?.updateCollection(tableRows);
    this.parallel?.updateCollection(this.rows);
  }

  public show(
    level: UrbaneLevel,
    datasets: string[],
    collection: FeatureCollection,
    onSelection: (ids: AutkId[]) => void,
    dimensions: string[],
    color: string,
    onColor: (column: string) => void,
    indicators: readonly CsvIndicator[] = [],
  ): void {
    this.color = color;
    this.chartResize?.disconnect();
    this.parallel?.destroy();
    this.table?.destroy();
    const inputs = indicatorFields(datasets, indicators);
    const names = new Map(inputs.map(({ field, label }) => [field, label]));
    names.set(SCORE_FIELD, 'Score');
    const tableRows = this.prepareRows(level, collection, indicators);
    this.table = new AutkPlot(this.tableHost, {
      type: 'table',
      collection: tableRows,
      attributes: { axis: ['label', SCORE_FIELD, ...inputs.map((input) => input.field)] },
      labels: { axis: ['Place', 'Score', ...inputs.map((input) => input.label)], title: '' },
      width: 'auto',
      events: [PlotEvent.CLICK],
    });
    this.table.events.on(PlotEvent.CLICK, ({ selection }) => {
      this.parallel?.setSelection(selection);
      onSelection(selection);
    });

    // Plot follows the host width. Expanding the comparison panel also changes its height.
    let chartHeight = 0;
    const drawParallel = () => {
      const height = this.parallelHost.clientHeight;
      if (height < 60 || height === chartHeight) return;
      chartHeight = height;
      const selection = this.table?.selection ?? [];
      this.parallel?.destroy();
      this.parallel = new AutkPlot(this.parallelHost, {
        type: 'parallel-coordinates',
        collection: this.rows,
        attributes: { axis: dimensions, color: this.color === 'none' ? undefined : this.color },
        labels: { axis: dimensions.map((field) => names.get(field) ?? field), title: ' ' },
        width: 'auto',
        height,
        margins: { top: 32, right: 32, bottom: 26, left: 32 },
        style: { colorMap: this.colorMap },
        events: [PlotEvent.BRUSH_Y, PlotEvent.STYLE_CHANGE],
      });
      this.parallel.setSelection(selection);
      this.parallel.events.on(PlotEvent.STYLE_CHANGE, ({ changes }) => {
        if (changes.colorAttribute === undefined) return;
        this.color = changes.colorAttribute ?? 'none';
        onColor(this.color);
      });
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

  public setSelection(ids: AutkId[]): void {
    this.table?.setSelection(ids);
    this.parallel?.setSelection(ids);
  }
}
