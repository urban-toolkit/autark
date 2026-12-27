/**
 * @fileoverview Scatter plot of two numeric attributes.
 *
 * Each point is one row: a feature, unless a transform gives other rows. Clicks and brushes select
 * the features of the points.
 *
 * @example
 * new AutkPlot(plotDiv, {
 *   type: 'scatterplot',
 *   collection: geojson,
 *   attributes: { axis: ['population', 'income'] },
 *   labels: { axis: ['Population', 'Income'], title: 'Population vs Income' }
 * });
 */

import * as d3 from 'd3';

import type { AutkDatum } from '../types-plot';

import type { PlotDefinition, PlotDrawContext } from './registered';

/** Default radius of a point mark in pixels. */
const POINT_RADIUS = 5;

/** Points of two numeric attributes (`axis[0]` on x, `axis[1]` on y). */
export const scatterplot: PlotDefinition = {
    name: 'scatterplot',
    label: 'Scatterplot',
    annotations: 'reference',
    series: true,
    topK: false,
    validate: config => {
        if ((config.attributes?.axis?.length ?? 0) < 2) throw new Error('Scatterplot requires two dimensions.');
    },
    // A point is one feature: its part is the share of that feature, shown as
    // an inner disc of that area, never as a value.
    highlight: { point: { mode: 'custom', preset: 'glyph' } },

    draw(context) {
        const { group, rows, value, style } = context;
        const [x, y] = gridAxes(context);
        // 0 hides the points, as a dense scatter needs; a negative or nonfinite radius is invalid and keeps the default.
        const requested = style?.radius;
        const radius = typeof requested === 'number' && Number.isFinite(requested) && requested >= 0 ? requested : POINT_RADIUS;

        group.selectAll('circle.autkMark')
            .data(rows)
            .join('circle')
            .attr('class', 'autkMark')
            .attr('cx', row => x(Number(value(row, 0)) || 0))
            .attr('cy', row => y(Number(value(row, 1)) || 0))
            .attr('r', radius)
            .append('title')
            .text(pointTitle(context, 2));
    },
};

/**
 * Tooltip of a point: the label and value of each of its first fields, one per line.
 * Shared by the scatter plot and the bubble chart.
 *
 * @param context Drawing context of the plot.
 * @param count Number of fields shown.
 * @returns The tooltip text of a row.
 */
export function pointTitle(context: PlotDrawContext, count: number): (row: AutkDatum) => string {
    const { fields, value, axisLabels, format, hasFormat } = context;
    const columns = fields.slice(0, count).map((field, i) => ({
        label: axisLabels[i] ?? field,
        display: hasFormat(i) ? format(i) : d3.format('~s'),
    }));
    return row => columns.map(({ label, display }, i) => `${label}: ${display(Number(value(row, i)) || 0)}`).join('\n');
}

/**
 * Linear scales of `axis[0]` and `axis[1]` over the rows, drawn as axes with light grid lines.
 * Shared by the scatter plot and the bubble chart.
 *
 * @param context Draw context of the plot.
 * @returns The x and y scales.
 */
export function gridAxes(context: PlotDrawContext) {
    const { rows, value, width, height, format, axisX, axisY, scaleDomain, setAnnotationObservations } = context;
    if (setAnnotationObservations) {
        const number = (raw: unknown) => typeof raw === 'number' || (typeof raw === 'string' && raw.trim()) ? Number(raw) : undefined;
        setAnnotationObservations({ axes: ['x', 'y'], rows: rows.map(row => ({ x: number(value(row, 0)), y: number(value(row, 1)) })) });
    }
    // Rows with no number on an axis (such as the cells of binning-2d) would all sit at zero.
    for (const index of [0, 1]) {
        if (rows.length > 0 && !rows.some(row => Number.isFinite(Number(value(row, index))) && value(row, index) !== '')) {
            throw new Error(`Scatterplot requires numbers on both axes: field ${index + 1} has none in these rows.`);
        }
    }
    const extent = (index: number): [number, number] => {
        const [min, max] = d3.extent(rows, (row: AutkDatum) => Number(value(row, index)) || 0);
        return min !== undefined && max !== undefined && Number.isFinite(min) && Number.isFinite(max)
            ? [min, max]
            : [0, 1];
    };
    const axisScale = (side: 'x' | 'y', index: number, range: [number, number]) => {
        const domain = scaleDomain?.(side, 'numeric') ?? extent(index);
        const constant = context.symlogConstant?.(side);
        if (constant === undefined) return d3.scaleLinear(domain, range);
        if (!Number.isFinite(constant) || constant <= 0) {
            throw new Error(`scales.${side}.symlogConstant must be a finite positive number.`);
        }
        return d3.scaleSymlog(domain, range).constant(constant);
    };
    const x = axisScale('x', 0, [0, width]);
    const y = axisScale('y', 1, [height, 0]);

    axisX(d3.axisBottom(x).tickSizeInner(-height).tickFormat(format(0)));
    axisY(d3.axisLeft(y).tickSizeInner(-width).tickFormat(format(1)));
    return [x, y] as const;
}
