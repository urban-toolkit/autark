/**
 * @fileoverview Parallel coordinates of several attributes per feature.
 *
 * One vertical axis per attribute (linear for numbers, points for categories) and one polyline
 * per row, a feature unless a transform gives other rows. Each axis is a brush area of its own, and clicking an
 * axis name colors the lines by that attribute. A selection from an aggregating view draws the
 * leading share of each line.
 *
 * @example
 * new AutkPlot(plotDiv, {
 *   type: 'parallel-coordinates',
 *   collection: geojson,
 *   attributes: { axis: ['height', 'type', 'value'] },
 *   labels: { axis: ['Height', 'Type', 'Value'], title: 'Multivariate Exploration' }
 * });
 */

import * as d3 from 'd3';

import type { AutkDatum } from '../types-plot';

import type { PlotDefinition } from './registered';

/** Scale of an axis: linear for numbers, points for categories. */
type AxisScale = { numeric: true; scale: d3.ScaleLinear<number, number> } | { numeric: false; scale: d3.ScalePoint<string> };

/** Polylines of the attributes in `axis`, one per feature. */
export const parallelCoordinates: PlotDefinition = {
    name: 'parallel-coordinates',
    label: 'Parallel coordinates',
    color: 'stroke',
    topK: false,
    markStyle: (_row, highlighted) => ({ opacity: highlighted ? 1 : 0.7, 'stroke-width': highlighted ? 3 : 2 }),
    highlight: { stroke: { mode: 'custom', preset: 'trace' } },

    draw({ svg, group, rows, fields, value, width, height, margins, format, axisLabels, colorAttribute, colorBy, interactive,
        setBrushScale, scaleDomain, visibleRows }) {
        // A scale per axis: linear when every value is a number, points otherwise.
        const categoriesByIndex = new Map<number, Set<string>>();
        const scales = new Map<string, AxisScale>(fields.map((field, index): [string, AxisScale] => {
            const values = rows.map(row => value(row, index)).filter(v => v !== null && v !== undefined);
            const domain = values.length === 0 ? scaleDomain?.('dimension', 'either', field) : undefined;
            if (domain ? typeof domain[0] === 'number' : values.every(v => !isNaN(Number(v)))) {
                const extent = scaleDomain?.('dimension', 'numeric', field)
                    ?? (values.length ? d3.extent(values, v => Number(v)) as [number, number] : [0, 1]);
                return [field, { numeric: true, scale: d3.scaleLinear(extent, [height, 0]) }];
            }
            const manual = scaleDomain?.('dimension', 'categorical', field);
            if (manual) categoriesByIndex.set(index, new Set(manual));
            const categories = manual ?? Array.from(new Set(rows.map(row => String(value(row, index)))));
            return [field, { numeric: false, scale: d3.scalePoint(categories, [height, 0]).padding(0.5) }];
        }));
        const categoryDomains = [...categoriesByIndex];
        const shown = categoryDomains.length ? visibleRows?.(row => categoryDomains.every(([index, keys]) => keys.has(String(value(row, index))))) ?? rows : rows;
        const x = d3.scalePoint(fields, [0, width]).padding(0.1);
        const yOf = (row: AutkDatum, field: string, index: number) => {
            const axis = scales.get(field)!;
            const v = value(row, index);
            if (v === null || v === undefined) return NaN;
            return axis.numeric ? axis.scale(Number(v) || 0) : axis.scale(String(v)) ?? 0;
        };
        const line = d3.line<[number, number]>().defined(([, y]) => Number.isFinite(y));

        group.selectAll('path.autkMark')
            .data(shown)
            .join('path')
            .attr('class', 'autkMark')
            .attr('d', row => line(fields.map((field, index) => [x(field) ?? 0, yOf(row, field, index)])) ?? '')
            .style('fill', 'none')
            .append('title')
            .text(row => fields.map((field, index) => {
                const v = value(row, index);
                return `${axisLabels[index] ?? field}: ${v === null || v === undefined ? 'No data' : scales.get(field)!.numeric ? d3.format('~s')(Number(v) || 0) : String(v)}`;
            }).join('\n'));

        // One axis per attribute, each its own brush area.
        const axes = svg.selectAll<SVGGElement, string>('g.autk-pcoords-axis')
            .data(fields)
            .join('g')
            .attr('class', 'autk-pcoords-axis autkBrush')
            .attr('autkBrushId', field => field)
            .attr('transform', field => `translate(${margins.left + (x(field) ?? 0)}, ${margins.top})`);
        axes.each(function (field, index) {
            const axis = scales.get(field)!;
            const g = d3.select<SVGGElement, string>(this);
            if (axis.numeric) {
                setBrushScale?.('y', axis.scale, field);
                g.call(d3.axisLeft(axis.scale).ticks(5).tickFormat(v => format(index, '~s')(Number(v))));
            } else {
                setBrushScale?.('y', axis.scale, field);
                g.call(d3.axisLeft(axis.scale));
            }
        });

        // Axis names over the brush areas; a click colors the lines by that attribute,
        // unless the plot is static (no events).
        let colored = colorAttribute;
        const names = svg.append('g')
            .attr('class', 'autkAxisLabels')
            .attr('transform', `translate(${margins.left}, ${margins.top})`)
            .selectAll('text.axis-label')
            .data(fields)
            .join('text')
            .attr('class', 'axis-label')
            .attr('text-anchor', 'middle')
            .attr('x', field => x(field) ?? 0)
            .attr('y', -9)
            .style('font-weight', '600')
            .style('cursor', interactive ? 'pointer' : 'default')
            .text((field, index) => axisLabels[index] ?? field);
        const showColored = () => names
            .attr('aria-pressed', field => interactive ? String(field === colored) : null)
            .style('fill', field => (field === colored ? '#cc3300' : '#000'))
            .style('text-decoration', field => (field === colored ? 'underline' : 'none'));
        if (interactive) {
            const activate = (field: string, input: 'pointer' | 'keyboard') => {
                colorBy(colored === field ? undefined : field, { dimension: field, input });
            };
            names.attr('role', 'button')
                .attr('tabindex', 0)
                .attr('data-autk-axis', field => field)
                .on('click', (_event, field) => activate(field, 'pointer'))
                .on('keydown', (event: KeyboardEvent, field) => {
                    if (event.key !== 'Enter' && event.key !== ' ') return;
                    event.preventDefault();
                    if (!event.repeat) activate(field, 'keyboard');
                });
        }
        showColored();
        return {
            showColorAttribute(attribute) {
                colored = attribute;
                showColored();
            },
        };
    },
};
