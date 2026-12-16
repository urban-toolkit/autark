import { hasRegisteredPlot, registerPlot, type AutkDatum } from '@urban-toolkit/autk-plot';
import { axisBottom, axisLeft, scalePoint, select } from 'd3';
import type { ColorHEX } from '@urban-toolkit/autk-core';
import type { ParcelLink } from './parcel-history';

export const lineageTimelineName = 'urban-chronicles-lineage-timeline';

type TimelineSeries = AutkDatum & {
  values: { timestamp: string; value: string }[];
  links: ParcelLink[];
  color: ColorHEX;
};

export function registerLineageTimeline() {
  if (hasRegisteredPlot(lineageTimelineName)) return;
  registerPlot({
    name: lineageTimelineName,
    color: 'stroke',
    highlight: 'boolean',
    markStyle: () => ({}),
    draw({ svg, group, rows, width, height, axisX, axisY, scaleDomain }) {
      svg.selectChildren('.plot-title').remove();
      const series = rows as TimelineSeries[];
      const years = scaleDomain?.('x', 'categorical') ?? [];
      const observations = series
        .flatMap((row) =>
          row.values.map(({ timestamp, value }) => ({
            key: `${timestamp}/${value}`,
            year: timestamp,
            lot: value,
            color: row.color,
            row,
          })),
        )
        .sort((a, b) => a.key.localeCompare(b.key));
      const lots = [...new Set(observations.map(({ lot }) => lot))];
      const byKey = new Map(observations.map((item) => [item.key, item]));
      const x = scalePoint(years, [Math.min(10, width / 2), width]);
      const y = scalePoint(lots, [0, height]).padding(0.5);
      const spacing = Math.max(1, Math.ceil(years.length / Math.max(1, Math.floor(width / 34))));
      axisX(axisBottom(x).tickValues(years.filter((_, i) => i % spacing === 0)), '');
      const labelSpacing = Math.max(1, Math.ceil(lots.length / Math.max(1, Math.floor(height / 20))));
      axisY(
        axisLeft(y)
          .tickSizeInner(-width)
          .tickPadding(9)
          .tickValues(lots.filter((_, i) => i % labelSpacing === 0)),
        '',
      );
      group
        .selectAll('line.lineage-year')
        .data(years)
        .join('line')
        .attr('class', 'lineage-year')
        .attr('data-track-year', (year) => year)
        .attr('x1', (year) => x(year)!)
        .attr('x2', (year) => x(year)!)
        .attr('y1', 0)
        .attr('y2', height);
      const links = series.flatMap(({ links, color }) =>
        links.flatMap(({ from, to }) => {
          const source = byKey.get(from);
          const target = byKey.get(to);
          if (!source || !target) return [];
          const x1 = x(source.year)!;
          const x2 = x(target.year)!;
          const y1 = y(source.lot)!;
          const y2 = y(target.lot)!;
          // End each stroke under its node so converging lines do not form a solid corner over the circle.
          const length = Math.hypot(x2 - x1, y2 - y1);
          const inset = Math.min(3, length / 3);
          const dx = length ? ((x2 - x1) * inset) / length : 0;
          const dy = length ? ((y2 - y1) * inset) / length : 0;
          return [{ source, target, color, x1: x1 + dx, x2: x2 - dx, y1: y1 + dy, y2: y2 - dy }];
        }),
      );
      group
        .selectAll('line.lineage-edge')
        .data(links)
        .join('line')
        .attr('class', 'lineage-edge')
        .attr('data-from', ({ source }) => source.key)
        .attr('data-to', ({ target }) => target.key)
        .attr('x1', ({ x1 }) => x1)
        .attr('x2', ({ x2 }) => x2)
        .attr('y1', ({ y1 }) => y1)
        .attr('y2', ({ y2 }) => y2)
        .attr('stroke-width', 2)
        .attr('stroke', ({ color }) => color);
      const incoming = new Map<string, number>();
      const outgoing = new Map<string, number>();
      for (const { source, target } of links) {
        incoming.set(target.key, (incoming.get(target.key) ?? 0) + 1);
        outgoing.set(source.key, (outgoing.get(source.key) ?? 0) + 1);
      }
      const label = (point: (typeof observations)[number]) => {
        const before = incoming.get(point.key) ?? 0;
        const after = outgoing.get(point.key) ?? 0;
        return [
          `BBL ${point.lot} · ${point.year}`,
          before > 1 ? `Inferred merge from ${before} lots` : '',
          after > 1 ? `Inferred split into ${after} lots` : '',
        ]
          .filter(Boolean)
          .join(' · ');
      };
      const points = group
        .selectAll('circle.lineage-point')
        .data(observations, (item) => (item as (typeof observations)[number]).key)
        .join('circle')
        .attr('class', 'autkMark lineage-point')
        .attr('data-observation', ({ key }) => key)
        .attr('tabindex', 0)
        .attr('role', 'button')
        .attr('aria-label', label)
        .attr('cx', ({ year }) => x(year)!)
        .attr('cy', ({ lot }) => y(lot)!)
        .attr('r', 3.5)
        .attr('fill', ({ color }) => color);
      points.append('title').text(label);
      points.each(function ({ row }) {
        select(this).datum(row);
      });
    },
  });
}
