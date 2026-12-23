// The three charts, drawn with autk-plot: scatter plot, time series, and histogram.
// The scatter plot is autk-plot's own. Autark 5 has no line chart with one line per group and no bar chart with overlaid
// groups, so the line charts and the histogram are plots this app registers (`registerPlot`), with the same axes, labels,
// formats and brushes as the built-in ones.
import * as d3 from 'd3';
import { AutkPlot, PlotEvent, PlotStyle, hasRegisteredPlot, registerPlot } from '@urban-toolkit/autk-plot';
import type { AutkDatum, PlotDrawContext, UnifiedPlotConfig } from '@urban-toolkit/autk-plot';
import { ColorMapDomainStrategy } from '@urban-toolkit/autk-core';
import type { ColorHEX } from '@urban-toolkit/autk-core';
import type { Brush, HistogramBrush } from './sql';

/** One line or histogram per query: `values` are [x, y] pairs. */
export interface Series { color: string; label: string; values: [number, number][] }

export interface ScatterOptions {
  series: { color: string; points: [number, number][] }[];
  xMax: number;
  xLabel: string;
  yMax: number;
  yLabel: string;
  /** The brushed rectangle, kept across redraws. */
  brush: Brush | null;
  /** Called with the new rectangle, or null when it is cleared. */
  onBrush: (b: Brush | null) => void;
}

export interface HistogramOptions {
  series: Series[];              // values: [bin index, share of the query's trips]
  bins: number;
  width: number;                 // bin width in the attribute's units
  label: string;
  brush: HistogramBrush | null;
  onBrush: (range: HistogramBrush | null) => void;
}

/**
 * What an overlay callback gets: an empty SVG group behind the lines (it ignores the pointer), the size of the plot area,
 * and the scales of the latest render. Draw into `layer`; it is cleared before each call.
 */
export interface PlotOverlay {
  layer: SVGGElement;
  /** Size of the plot area in pixels (the layer's origin is its top left corner). */
  width: number;
  height: number;
  /** Pixel position of an x rank (buckets are ranked 0, 1, ... in order) and of a y value. */
  x: (rank: number) => number;
  y: (value: number) => number;
  /** The rank of the first bucket not before `key`, or one past the last. */
  rankOf: (key: string) => number;
}

const PER_QUERY = 1500;      // autk-plot draws one SVG circle per row, so fewer points than the canvas version
const queryNames = (n: number) => Array.from({ length: n }, (_, i) => `Query ${String(i + 1).padStart(2, '0')}`);
const point = (properties: Record<string, unknown>) => ({ type: 'Feature' as const, geometry: { type: 'Point' as const, coordinates: [0, 0] }, properties });
/** Colors a plot's marks by query, in the queries' own colors. */
const queryColors = (colors: string[]) => ({
  type: 'categorical' as const, colors: colors as ColorHEX[],
  domainSpec: { type: ColorMapDomainStrategy.USER as const, params: queryNames(colors.length) },
});

const plots = new Map<HTMLElement, AutkPlot>();
export function disposePlots(root: HTMLElement) {
  for (const el of plots.keys()) if (root.contains(el)) replace(el);
}
function replace(el: HTMLElement) {
  plots.get(el)?.destroy();
  plots.delete(el);
  scatterStates.delete(el);
  el.replaceChildren();
}

const scatterStates = new WeakMap<HTMLElement, {
  key: string; series: ScatterOptions['series']; plot: AutkPlot; brush: Brush | null;
}>();

function replayScatterBrush(plot: AutkPlot, brush: Brush | null) {
  if (!brush) return plot.setBrushExtent(null);
  const result = plot.setBrushExtent({ data: {
    x: { kind: 'numeric', domain: [brush.x0, brush.x1] },
    y: { kind: 'numeric', domain: [brush.y0, brush.y1] },
  } });
  if (!result.applied) plot.setBrushExtent(null);
}

/**
 * One feature per sampled trip, with the query as the color category. The plot is kept between redraws when the sample is
 * unchanged (a brush does not change it), so that the brush box stays on screen.
 */
export function drawScatterAutk(el: HTMLElement, o: ScatterOptions): void {
  const key = JSON.stringify([o.xLabel, o.xMax, o.yLabel, o.yMax, o.series.map(s => s.color)]);

  const shown = scatterStates.get(el);
  if (shown && shown.key === key && plots.get(el) === shown.plot &&
    shown.series.every((s, i) => s.points === o.series[i]?.points)) {
    if (JSON.stringify(shown.brush) !== JSON.stringify(o.brush)) {
      replayScatterBrush(shown.plot, o.brush);
      shown.brush = o.brush;
    }
    return;
  }

  replace(el);
  const names = queryNames(o.series.length);
  const rows = o.series.flatMap((s, i) => s.points.slice(0, PER_QUERY).map(([x, y]) => ({ x, y, query: names[i] })));
  if (!rows.length && !o.brush) return;
  PlotStyle.setHighlightColor('#222222');       // a selected mark takes this color, whatever its query's color is
  const plot = new AutkPlot(el, {
    type: 'scatterplot',
    collection: { type: 'FeatureCollection', features: rows.map(point) },
    attributes: { axis: ['x', 'y'], color: 'query' },
    labels: { axis: [o.xLabel, o.yLabel], title: ' ' },
    style: { radius: 2, colorMap: queryColors(o.series.map(s => s.color)) },
    width: 'auto', height: 210,
    margins: { left: 44, right: 10, top: 14, bottom: 40 },
    events: [PlotEvent.BRUSH],
    scales: { x: { domain: [0, o.xMax] }, y: { domain: [0, o.yMax] } },
    preserveBrushOnResize: true,
  });
  const state = { key, series: o.series, plot, brush: o.brush };
  scatterStates.set(el, state);
  if (o.brush) replayScatterBrush(plot, o.brush);

  // A brush reports its box in data units; the query runs once the pointer is released.
  plots.set(el, plot);
  plot.events.on(PlotEvent.BRUSH, ({ extent, source, phase }) => {
    if (phase !== 'end' || source !== 'pointer') return;
    const x = extent?.data?.x, y = extent?.data?.y;
    const brush = x?.kind === 'numeric' && y?.kind === 'numeric'
      ? { x0: x.domain[0], x1: x.domain[1], y0: y.domain[0], y1: y.domain[1] }
      : null;
    state.brush = brush;
    o.onBrush(brush);
  });
}

// ---- Line charts: one line per query ----------------------------------------------------------------------------------

/** The page's overlay of a line chart, and where the latest render can draw it. */
interface LineState { fn?: (o: PlotOverlay) => void; context?: PlotOverlay }
const lineStates = new WeakMap<HTMLElement, LineState>();
const kept = new WeakMap<HTMLElement, string>();

function drawOverlay(state: LineState) {
  if (!state.context) return;
  state.context.layer.replaceChildren();
  state.fn?.(state.context);
}

/** Rows are one per query and bucket (`key`, its `rank`, `value`, the query's `color`); each query is a path. */
function drawLines({ svg, group, rows, width, height, axisX, axisY, format, xTickLabel }: PlotDrawContext) {
  const keys: string[] = [];
  for (const row of rows) keys[Number(row!.rank)] ??= String(row!.key);
  const x = d3.scalePoint(keys, [0, width]);
  const rank = (r: number) => (keys.length > 1 ? (r * width) / (keys.length - 1) : width / 2);
  const y = d3.scaleLinear([0, d3.max(rows, r => Number(r!.value)) || 1], [height, 0]).nice();

  // The page's marks go first, behind the lines.
  const layer = group.append('g').attr('class', 'taxivis-overlay').style('pointer-events', 'none');
  const host = svg.node()?.parentElement;
  const state = host ? lineStates.get(host) : undefined;
  if (state) {
    state.context = { layer: layer.node()!, width, height, x: rank, y, rankOf: key => d3.bisectLeft(keys, key) };
    drawOverlay(state);
  }

  const byQuery = d3.group(rows, r => String(r!.query));
  // a value that is not a number (a mean over an hour with no trip) breaks the line
  const has = (r: AutkDatum) => Number.isFinite(Number(r!.value));
  const line = d3.line<AutkDatum>(r => rank(Number(r!.rank)), r => y(Number(r!.value))).defined(has);
  for (const series of byQuery.values()) {
    group.append('path').attr('class', 'taxivis-line').attr('d', line(series))
      .attr('fill', 'none').attr('stroke', String(series[0]!.color)).attr('stroke-width', 1.5);
  }
  // Every row is drawn, as context of the lines: a line chart brushes ranges, not points.
  group.selectAll('circle.autkContext').data(rows).join('circle').attr('class', 'autkContext')
    .attr('cx', r => rank(Number(r!.rank))).attr('cy', r => (has(r) ? y(Number(r!.value)) : height)).attr('r', 0);

  const labelled = xTickLabel ? keys.filter(k => xTickLabel(k) !== '') : keys;
  axisX(d3.axisBottom(x).tickValues(labelled).tickSizeOuter(0).tickFormat(k => (xTickLabel ? xTickLabel(k) : k)));
  axisY(d3.axisLeft(y).ticks(5).tickSizeInner(-width).tickFormat(format(1)));
}

/** One line per series, in the series' colors. */
export function drawLinesAutk(
  el: HTMLElement,
  o: {
    series: { color: string; values: [number, number][] }[];
    /** Bucket key of an x value: the text the brush reports and `xTickLabel` reads. Keys sort in x order. */
    key: (x: number) => string;
    labels: [string, string]; height: number; bottom: number;
    /** Brushing along x calls this with the range's first and last bucket keys; the chart then has a brush. */
    onRange?: (from: string, to: string) => void;
    /** Tick text from a bucket key; an empty string leaves the tick out. */
    xTickLabel: (key: string) => string;
    /** Draws the page's own marks (a shaded window) behind the lines. Called on every render, even when the chart is kept. */
    overlay?: (o: PlotOverlay) => void;
  },
): void {
  if (!hasRegisteredPlot('taxivis-lines')) registerPlot({ name: 'taxivis-lines', draw: drawLines, topK: false });
  // As with the scatter plot, a chart whose data did not change is kept, so its brush box stays on screen.
  const key = JSON.stringify([o.labels, o.series.map(s => [s.color, s.values])]);
  const old = lineStates.get(el);
  if (kept.get(el) === key && el.firstChild && old) { old.fn = o.overlay; drawOverlay(old); return; }
  kept.set(el, key);
  replace(el);
  const names = queryNames(o.series.length);
  if (!o.series.some(s => s.values.length)) return;
  lineStates.set(el, { fn: o.overlay });
  const config: UnifiedPlotConfig = {
    type: 'registered', plot: 'taxivis-lines',
    collection: {
      type: 'FeatureCollection',
      features: o.series.flatMap((s, i) => s.values.map(([x, value], rank) => point({ key: o.key(x), rank, value, query: names[i], color: s.color }))),
    },
    attributes: { axis: ['key', 'value'] },
    labels: { axis: o.labels, title: ' ' },
    ticks: { x: { label: o.xTickLabel } },
    width: 'auto', height: o.height,
    margins: { left: 46, right: 10, top: 10, bottom: o.bottom },
    events: o.onRange ? [PlotEvent.BRUSH_X] : [],
  };
  const plot = new AutkPlot(el, config);
  plots.set(el, plot);
  const onRange = o.onRange;
  if (onRange) {
    plot.events.on(PlotEvent.BRUSH_X, ({ extent, source, phase }) => {
      if (phase !== 'end' || source !== 'pointer') return;
      const x = extent?.data?.x;
      if (x?.kind === 'categorical' && x.keys.length) onRange(x.keys[0], x.keys[x.keys.length - 1]);
    });
  }
}

// ---- Histogram: one translucent bar per bin and query, overlaid -------------------------------------------------------

/** Rows are one per query and bin (`bin`, `share`); the plot colors them by query. */
function drawHistogram({ group, rows, width, height, axisX, axisY, format, xTickLabel }: PlotDrawContext) {
  const bins = Array.from(new Set(rows.map(r => String(r!.bin))));
  const x = d3.scaleBand(bins, [0, width]).padding(0);
  const y = d3.scaleLinear([0, d3.max(rows, r => Number(r!.share)) || 1], [height, 0]).nice();
  group.selectAll('rect.autkMark').data(rows).join('rect').attr('class', 'autkMark')
    .attr('x', r => x(String(r!.bin))!).attr('width', x.bandwidth())
    .attr('y', r => y(Number(r!.share))).attr('height', r => height - y(Number(r!.share)));
  const labelled = xTickLabel ? bins.filter(b => xTickLabel(b) !== '') : bins;
  axisX(d3.axisBottom(x).tickValues(labelled).tickSizeOuter(0).tickFormat(b => (xTickLabel ? xTickLabel(b) : b)));
  axisY(d3.axisLeft(y).ticks(4).tickSizeInner(-width).tickFormat(format(1)));
}

/** The histogram, as shares of each query's trips. The bins come from SQL, so there is no transform. */
export function drawHistogramAutk(el: HTMLElement, o: HistogramOptions): void {
  if (!hasRegisteredPlot('taxivis-histogram')) {
    registerPlot({ name: 'taxivis-histogram', draw: drawHistogram, topK: false, markStyle: () => ({ 'fill-opacity': 0.45 }) });
  }
  replace(el);
  const names = queryNames(o.series.length);
  if (!o.series.length || (!o.brush && !o.series.some(s => s.values.length))) return;
  const features = o.series.flatMap((s, i) => {
    const share = new Map(s.values);
    return Array.from({ length: o.bins }, (_, bin) => point({ bin: String(bin), share: share.get(bin) ?? 0, query: names[i] }));
  });
  const every = Math.max(1, Math.round(o.bins / 6 / 5) * 5);      // about six labeled ticks, on round bins
  const plot = new AutkPlot(el, {
    type: 'registered', plot: 'taxivis-histogram',
    collection: { type: 'FeatureCollection', features },
    attributes: { axis: ['bin', 'share'], color: 'query' },
    labels: { axis: [o.label, 'share of trips'], title: ' ' },
    style: { colorMap: queryColors(o.series.map(s => s.color)) },
    ticks: { x: { label: key => (Number(key) % every === 0 ? String(+(Number(key) * o.width).toFixed(2)) : '') }, y: { format: '.0%' } },
    width: 'auto', height: 150,
    margins: { left: 46, right: 10, top: 10, bottom: 40 },
    events: [PlotEvent.BRUSH_X],
    preserveBrushOnResize: true,
  });
  plots.set(el, plot);
  if (o.brush) {
    const [first, last] = o.brush;
    const keys = Array.from({ length: o.bins }, (_, i) => i).filter(i => i >= first && i <= last).map(String);
    plot.setBrushExtent({ data: { x: { kind: 'categorical', keys } } });
  }
  plot.events.on(PlotEvent.BRUSH_X, ({ extent, source, phase }) => {
    if (phase !== 'end' || source !== 'pointer') return;
    const range = extent?.normalized?.x;
    if (!range) {
      o.onBrush(null);
      return;
    }
    const lo = Math.max(0, Math.floor(range[0] * o.bins));
    const hi = Math.min(o.bins - 1, Math.ceil(range[1] * o.bins - 1e-8) - 1);
    o.onBrush(lo <= hi ? [lo, hi] : null);
  });
}
