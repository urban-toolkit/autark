import {
  featureId,
  hasRegisteredPlot,
  registerPlot,
  registerTransform,
  type AutkDatum,
  type PlotDefinition,
  type TransformDefinition,
} from '@urban-toolkit/autk-plot';
import { button } from '@urban-toolkit/autk-ui/dom';
import { axisLeft, axisTop, scaleBand } from 'd3';
import type { ColorHEX } from '@urban-toolkit/autk-core';
import { missingColor } from './color';

export const matrixPlotName = 'urban-chronicles-matrix';
export const matrixTransformName = 'urban-chronicles-year-cells';
export const matrixHeaderHeight = 43;

type MatrixCell = AutkDatum & {
  x: string;
  y: string;
  yOrder: number;
  label: string;
  value: number | null;
  lineage: string | null;
  observed: boolean;
};

export type MatrixPlotOptions = {
  years: number[];
  year: number;
  sortYear: number | null;
  ascending: boolean;
  page: number;
  pageSize: number;
  anchor?: string;
  colorByLineage?: boolean;
  groupColors?: ReadonlyMap<string, ColorHEX>;
  controls?: {
    heading: string;
    sort: (year: number | null) => void;
    selectYear: (year: number) => void;
    open: (id: string) => void;
    hoverName: (id: string | null) => void;
    toggleSeries: (id: string) => void;
    describe: (id: string, year: number, value: number | null) => string;
    setPage: (page: number) => void;
  };
};

const byName = new Intl.Collator('en-US', { numeric: true }).compare;

export const matrixTransform: TransformDefinition = {
  name: matrixTransformName,
  shape: 'binning-2d',
  run(rows, options) {
    const { years, sortYear, ascending, pageSize, page, anchor, colorByLineage } = options as MatrixPlotOptions;
    const orderYear = sortYear;
    const column = orderYear === null ? -1 : years.indexOf(orderYear);
    const firstLineage = colorByLineage
      ? new Map(rows.map((row) => [row, (row.lineages as (string | null)[]).find((id) => id !== null)]))
      : null;
    const lineagesInColumn = new Set(column >= 0 && colorByLineage ? rows.map((row) => row.lineages[column]) : []);
    const ordered = [...rows].sort((a, b) => {
      if (firstLineage) {
        const left = firstLineage.get(a);
        const right = firstLineage.get(b);
        if (left !== right) {
          if (left === undefined) return 1;
          if (right === undefined) return -1;
          if (column >= 0) {
            if (lineagesInColumn.has(left) !== lineagesInColumn.has(right)) {
              return Number(lineagesInColumn.has(right)) - Number(lineagesInColumn.has(left));
            }
          }
          return byName(left, right) * (ascending ? 1 : -1);
        }
        const first = (row: AutkDatum) =>
          (row.observed as boolean[] | undefined)?.indexOf(true) ??
          (row.lineages as (string | null)[]).findIndex((id) => id !== null);
        return first(a) - first(b) || byName(a.label, b.label);
      }
      if (column >= 0) {
        const left = colorByLineage ? a.lineages[column] : a.values[column];
        const right = colorByLineage ? b.lineages[column] : b.values[column];
        if (left === null && right !== null) return 1;
        if (right === null && left !== null) return -1;
        if (left !== null && right !== null && left !== right) {
          const order = colorByLineage ? byName(left, right) : left - right;
          return order * (ascending ? 1 : -1);
        }
      }
      return byName(a.label, b.label) * (column < 0 && !ascending ? -1 : 1);
    });
    const anchorIndex = anchor === undefined ? -1 : ordered.findIndex((row) => row.location === anchor);
    const currentPage =
      anchorIndex >= 0
        ? Math.floor(anchorIndex / pageSize)
        : Math.min(page, Math.max(0, Math.ceil(rows.length / pageSize) - 1));
    const pageRows = ordered.slice(currentPage * pageSize, (currentPage + 1) * pageSize);
    const cells = pageRows.flatMap((row, yOrder) =>
      years.map((year, xOrder) => ({
        autkIds: row.autkIds!,
        x: String(year),
        y: String(row.location),
        xOrder,
        yOrder,
        label: String(row.label),
        count: row.values[xOrder] === null ? 0 : 1,
        value: row.values[xOrder] as number | null,
        observed: Boolean(row.observed?.[xOrder]),
        lineage: colorByLineage ? (row.lineages[xOrder] as string | null) : null,
      })),
    );
    const rowIds = cells.map((cell) => `cell:${cell.autkIds[0]}:${cell.x}`);
    const pairs = cells.map((cell, index) => ({
      source: featureId(cell.autkIds[0]),
      target: rowIds[index],
      weight: 1,
    }));
    return {
      rows: cells,
      page: currentPage,
      provenance: {
        stages: [{ name: 'D1', label: 'Location-year cells', ids: rowIds }],
        relations: [{ source: 'D0', target: 'D1', pairs }],
        rowIds,
        // Each display cell carries its location, including cells with no numeric observation.
        contributions: pairs.map(({ source, target }, index) => ({ source, target, value: 1, group: cells[index].x })),
      },
    };
  },
};

function sortButton(options: MatrixPlotOptions, year: number | null) {
  const sorted = year === options.sortYear;
  const ascending = sorted && options.ascending;
  const nextAscending = sorted ? !ascending : year === null;
  const field = options.colorByLineage
    ? year === null
      ? 'lot lineage'
      : `lot lineage, prioritizing ${year}`
    : (year ?? 'name');
  const label = `Sort rows by ${field} ${nextAscending ? 'ascending' : 'descending'}`;
  const control = button({
    label: '',
    title: label,
    className: 'matrix-sort',
    onClick: () => options.controls?.sort(year),
  }).element;
  control.dataset.matrixKey = `sort:${year ?? 'name'}`;
  control.dataset.direction = ascending ? 'up' : 'down';
  control.setAttribute('aria-label', label);
  control.setAttribute('aria-pressed', String(sorted));
  return control;
}

export const matrixDefinition: PlotDefinition = {
  name: matrixPlotName,
  transforms: [matrixTransformName],
  requiresTransform: true,
  topK: false,
  color: 'stroke',
  highlight: 'boolean',
  markStyle: () => ({ stroke: 'transparent' }),
  draw({ svg, group, rows, width, height, dataColor, options, transform }) {
    const config = options as MatrixPlotOptions;
    const { controls, years, year, pageSize } = config;
    const cells = rows as MatrixCell[];
    const labels = new Map(cells.map((cell) => [cell.y, cell.label]));
    const yearWidth = 18;
    const labelWidth = Math.min(
      Math.round(width * 0.25) + 27,
      Math.max(64, width - years.length * yearWidth),
      width - 45,
    );
    const rowHeight = (height - matrixHeaderHeight) / pageSize;
    const x = scaleBand(years.map(String), [labelWidth, width]);
    const y = scaleBand([...labels.keys()], [matrixHeaderHeight, matrixHeaderHeight + rowHeight * labels.size]);
    svg.selectChildren('.plot-title').remove();
    svg.attr('role', 'group').attr('aria-labelledby', 'matrix-heading');

    group
      .selectAll('rect.heat-cell')
      .data(cells)
      .join('rect')
      .attr('class', 'autkMark heat-cell')
      .attr('role', 'button')
      .attr('tabindex', 0)
      .attr('aria-pressed', 'false')
      .attr(
        'aria-label',
        (cell) => controls?.describe(cell.y, Number(cell.x), cell.value) ?? `${cell.label} · ${cell.x}`,
      )
      .attr('data-matrix-key', (cell) => `cell:${cell.y}:${cell.x}`)
      .attr('data-location', (cell) => cell.y)
      .attr('data-observation', (cell) => `${cell.x}/${cell.y}`)
      .attr('data-active', (cell) => String(Number(cell.x) === year))
      .attr('data-autk-highlight', (cell) => (Number(cell.x) === year ? 'boolean' : 'none'))
      .attr('x', (cell) => x(cell.x)! + 2)
      .attr('y', (cell) => y(cell.y)! + 0.5)
      .attr('width', Math.max(1, x.bandwidth() - 2))
      .attr('height', Math.max(1, y.bandwidth() - 1))
      .attr('fill', (cell) => {
        if (config.colorByLineage) {
          if (!cell.observed) return '#e9edf2';
          return config.groupColors?.get(cell.lineage ?? '') ?? missingColor;
        }
        return cell.value === null ? missingColor : dataColor(cell);
      });

    if (!controls) return;
    const name = document.createElement('div');
    name.className = 'matrix-header-control matrix-name';
    const heading = document.createElement('span');
    heading.textContent = controls.heading;
    name.append(sortButton(config, null), heading);
    group.append('foreignObject').attr('width', labelWidth).attr('height', matrixHeaderHeight).node()!.append(name);

    group
      .append('g')
      .attr('class', 'matrix-axis')
      .call(
        axisTop(x)
          .tickSize(0)
          .tickFormat(() => ''),
      )
      .selectAll<SVGGElement, string>('.tick')
      .append('foreignObject')
      .attr('x', -x.bandwidth() / 2 + 1)
      .attr('width', Math.max(1, x.bandwidth() - 1))
      .attr('height', matrixHeaderHeight)
      .each(function (tick) {
        const target = Number(tick);
        const cell = document.createElement('div');
        cell.className = 'matrix-header-control';
        const label = `Show ${tick} on the map`;
        const release = button({
          label: x.bandwidth() < 40 ? tick.slice(-2) : tick,
          title: label,
          className: 'matrix-year',
          onClick: () => controls.selectYear(target),
        }).element;
        release.dataset.trackYear = tick;
        release.dataset.matrixKey = `head:${tick}`;
        release.setAttribute('aria-label', label);
        release.setAttribute('aria-pressed', String(target === year));
        cell.append(sortButton(config, target), release);
        this.append(cell);
      });

    group
      .append('g')
      .attr('class', 'matrix-axis')
      .call(
        axisLeft(y)
          .tickSize(0)
          .tickFormat(() => ''),
      )
      .selectAll<SVGGElement, string>('.tick')
      .append('foreignObject')
      .attr('y', -y.bandwidth() / 2)
      .attr('width', labelWidth)
      .attr('height', y.bandwidth())
      .each(function (id) {
        const label = labels.get(id)!;
        const row = document.createElement('div');
        row.className = 'matrix-row-label';
        row.dataset.row = id;
        const pinLabel = config.colorByLineage ? `Toggle lineage for ${label}` : `${label} on the line chart`;
        const pin = button({
          label: '',
          title: pinLabel,
          className: 'matrix-dot',
          onClick: () => controls.toggleSeries(id),
        }).element;
        pin.dataset.matrixKey = `series:${id}`;
        pin.dataset.series = id;
        pin.setAttribute('aria-label', pinLabel);
        const drill = button({ label, title: `Open ${label}`, onClick: () => controls.open(id) }).element;
        drill.dataset.matrixKey = `row:${id}`;
        drill.addEventListener('pointerenter', () => controls.hoverName(id));
        drill.addEventListener('pointerleave', () => controls.hoverName(null));
        const text = document.createElement('span');
        text.textContent = label;
        drill.replaceChildren(text);
        row.append(pin, drill);
        this.append(row);
      });
    controls.setPage(transform?.preset === 'registered' ? Number(transform.page) : config.page);
  },
};

export function registerMatrixPlot() {
  if (hasRegisteredPlot(matrixPlotName)) return;
  registerTransform(matrixTransform);
  registerPlot(matrixDefinition);
}
