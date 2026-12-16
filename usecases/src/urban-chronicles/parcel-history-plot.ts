import {
  AutkPlot,
  featureId,
  hasRegisteredPlot,
  registerPlot,
  registerTransform,
  type AutkDatum,
} from '@urban-toolkit/autk-plot';
import { geoPath, geoTransform, linkVertical, select } from 'd3';
import type { FeatureCollection } from 'geojson';
import type { ColorHEX } from '@urban-toolkit/autk-core';
import { missingColor } from './color';
import { lineageLabel, type Footprint, type ParcelLink, type Period } from './parcel-history';

const plotName = 'urban-chronicles-parcel-history';
const transformName = 'urban-chronicles-footprint-periods';
const maxFootprintHeight = 172;
const periodHeaderHeight = 18;
const periodGap = 6;
const plotInset = 6;

type Options = {
  periods: Period[];
  links: ParcelLink[];
  parentColors: ReadonlyMap<string, ColorHEX>;
  lineages: ReadonlyMap<string, string>;
};
type PlotOptions = Options & {
  isCurrent: (lot: string, start: number, end: number) => boolean;
};
type SelectFootprint = (lot: string, start: number, end: number) => void;
type Mark = AutkDatum & { start: number; end: number; index: number; footprint: Period['lots'][number] };
type Point = [number, number];

function periodLabel({ start, end }: Pick<Period, 'start' | 'end'>) {
  return start === end ? String(start) : `${start}–${end}`;
}

function footprintLabel(row: Mark, lineage?: string) {
  const { lot, parent } = row.footprint;
  return `BBL ${lot} · ${periodLabel(row)} · ${parent ? `Parent BBL ${parent}` : 'No inferred parent'}${lineage ? ` · ${lineageLabel(lineage)}` : ''}`;
}

export function highlightParcelLinks(plot: Element, hoverKey: string | null = null) {
  const footprints = [...plot.querySelectorAll<SVGPathElement>('.parcel-footprint')];
  const [hoverYear, hoverLot] = hoverKey?.split('/') ?? [];
  const incoming = new Set<string>();
  const outgoing = new Set<string>();
  for (const footprint of footprints) {
    const { lot, start, end } = footprint.dataset;
    const hovered = lot === hoverLot && Number(start) <= Number(hoverYear) && Number(hoverYear) <= Number(end);
    if (hovered || footprint.hasAttribute('data-current')) {
      // A footprint can represent several releases. Visible links enter at the start and leave at the end.
      incoming.add(`${start}/${lot}`);
      outgoing.add(`${end}/${lot}`);
    }
    footprint.toggleAttribute('data-tracked', hovered);
  }

  const predecessors = new Set<string>();
  const successors = new Set<string>();
  for (const link of plot.querySelectorAll<SVGPathElement>('.parcel-link')) {
    const { from, to } = link.dataset;
    const enters = incoming.has(to!);
    const leaves = outgoing.has(from!);
    if (enters) predecessors.add(from!);
    if (leaves) successors.add(to!);
    link.toggleAttribute('data-connected', enters || leaves);
    if (enters || leaves) link.parentElement?.append(link);
  }

  for (const footprint of footprints) {
    const { lot, start, end } = footprint.dataset;
    footprint.toggleAttribute('data-related', predecessors.has(`${end}/${lot}`) || successors.has(`${start}/${lot}`));
  }
}

/** Draws interaction strokes above the footprints and merge outlines without intercepting pointer events. */
export function paintFootprintOutlines(host: Element) {
  const overlay = host.querySelector<SVGGElement>('.parcel-highlight-overlay');
  if (!overlay) return;
  const matches = host.querySelectorAll<SVGPathElement>(
    '.parcel-footprint:is([data-tracked], [data-related], [aria-pressed="true"], :focus-visible)',
  );
  const outlines = Array.from(matches, (footprint) => ({
    footprint,
    selected: footprint.getAttribute('aria-pressed') === 'true',
    focused: footprint.matches(':focus-visible'),
    current: footprint.hasAttribute('data-current'),
  }));
  outlines.sort(
    (a, b) =>
      Number(a.selected) - Number(b.selected) ||
      Number(a.current) - Number(b.current) ||
      Number(a.focused) - Number(b.focused),
  );
  select(overlay)
    .selectAll('path')
    .data(outlines)
    .join('path')
    .attr('class', 'parcel-highlight-outline')
    .attr('d', ({ footprint }) => footprint.getAttribute('d'))
    .attr('transform', ({ footprint }) => footprint.getAttribute('transform'))
    .attr('data-selected', ({ selected }) => (selected ? '' : null))
    .attr('data-current', ({ current }) => (current ? '' : null))
    .attr('data-focused', ({ focused }) => (focused ? '' : null));
}

function register() {
  if (hasRegisteredPlot(plotName)) return;
  registerTransform({
    name: transformName,
    shape: 'category-value',
    run(rows, options) {
      const { periods } = options as Options;
      const ids = new Map(rows.map((row) => [String(row.observation), row.autkIds ?? []]));
      const marks = periods.flatMap(({ start, end, lots }, index) =>
        lots.map((footprint) => ({
          label: footprint.key,
          value: start,
          start,
          end,
          index,
          footprint,
          autkIds: Array.from(
            { length: end - start + 1 },
            (_, year) => ids.get(`${start + year}/${footprint.lot}`) ?? [],
          ).flat(),
        })),
      );
      const rowIds = marks.map((mark) => `footprint:${mark.label}`);
      const pairs = marks.flatMap(({ autkIds }, index) =>
        autkIds.map((id) => ({ source: featureId(id), target: rowIds[index], weight: 1 })),
      );
      return {
        rows: marks,
        provenance: {
          stages: [{ name: 'D1', label: 'Footprint periods', ids: rowIds }],
          relations: [{ source: 'D0', target: 'D1', pairs }],
          rowIds,
          contributions: pairs.map(({ source, target }) => ({ source, target, value: 1 })),
        },
      };
    },
  });
  registerPlot({
    name: plotName,
    transforms: [transformName],
    requiresTransform: true,
    color: 'stroke',
    highlight: 'boolean',
    markStyle: () => ({ stroke: '#37536a' }),
    draw({ svg, group, rows, options, width }) {
      const { periods, links, parentColors, lineages, isCurrent, onSelect } = options as PlotOptions & {
        onSelect: SelectFootprint;
      };
      const marks = rows as Mark[];
      const collection: FeatureCollection = {
        type: 'FeatureCollection',
        features: marks.map(({ footprint }) => footprint.shape),
      };
      svg.selectChildren('.plot-title').remove();
      svg.attr('role', 'group').attr('aria-label', 'Historical parcel footprints');
      const geographic = geoPath();
      const [[west, south], [east, north]] = geographic.bounds(collection);
      const longitudeScale = Math.cos((((north + south) / 2) * Math.PI) / 180);
      const scale = Math.min(
        Math.max(1, width - 2 * plotInset) / Math.max((east - west) * longitudeScale, 1e-9),
        maxFootprintHeight / Math.max(north - south, 1e-9),
      );
      const footprintHeight = Math.ceil((north - south) * scale);
      let plotHeight = 0;
      const periodRows = periods.map((period) => {
        const top = plotHeight;
        plotHeight += periodHeaderHeight + periodGap + (period.lots.length ? footprintHeight : 0);
        return { period, top };
      });
      svg.attr('height', plotHeight).style('height', `${plotHeight}px`);
      const project = (lon: number, lat: number): Point => [
        width / 2 + (lon - (west + east) / 2) * scale * longitudeScale,
        periodHeaderHeight + (north - lat) * scale,
      ];
      const path = geoPath(
        geoTransform({
          point(lon, lat) {
            this.stream.point(...project(lon, lat));
          },
        }),
      );
      const starts = new Map<string, Point>();
      const ends = new Map<string, Point>();
      for (const { index, start, end, footprint } of marks) {
        const { geometry } = footprint.shape;
        const polygons = geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates;
        let top: Point | undefined;
        let bottom: Point | undefined;
        for (const [outer] of polygons) {
          for (const [lon, lat] of outer ?? []) {
            const point = project(lon, lat);
            if (!top || point[1] < top[1]) top = point;
            if (!bottom || point[1] > bottom[1]) bottom = point;
          }
        }
        const offset = periodRows[index].top;
        if (top) starts.set(`${start}/${footprint.lot}`, [top[0], top[1] + offset]);
        if (bottom) ends.set(`${end}/${footprint.lot}`, [bottom[0], bottom[1] + offset]);
      }
      const curve = linkVertical<{ from: string; to: string; source: Point; target: Point }, Point>()
        .x((p) => p[0])
        .y((p) => p[1]);
      group
        .append('g')
        .selectAll('path.parcel-link')
        .data(
          links.flatMap(({ from, to }) => {
            const source = ends.get(from);
            const target = starts.get(to);
            return source && target ? [{ from, to, source, target }] : [];
          }),
        )
        .join('path')
        .attr('class', 'parcel-link')
        .attr('data-from', ({ from }) => from)
        .attr('data-to', ({ to }) => to)
        .attr('aria-hidden', 'true')
        .attr('d', curve);
      const nodes = group
        .selectAll<SVGPathElement, Mark>('path.parcel-footprint')
        .data(marks)
        .join('path')
        .attr('class', 'autkMark parcel-footprint')
        .attr('role', 'button')
        .attr('tabindex', 0)
        .attr('data-lot', ({ footprint }) => footprint.lot)
        .attr('data-start', ({ start }) => start)
        .attr('data-end', ({ end }) => end)
        .attr('aria-pressed', ({ footprint, start, end }) => String(isCurrent(footprint.lot, start, end)))
        .attr('data-current', ({ footprint, start, end }) => (isCurrent(footprint.lot, start, end) ? '' : null))
        .attr('aria-label', (row) => `Show on map · ${footprintLabel(row, lineages.get(row.footprint.key))}`)
        .attr('fill', ({ footprint }) => parentColors.get(footprint.parent ?? '') ?? missingColor)
        .attr('transform', ({ index }) => `translate(0,${periodRows[index].top})`)
        .attr('d', ({ footprint }) => path(footprint.shape))
        // The application owns the selection through the shared lot and year.
        .on('click', (_event, { footprint, start, end }) => onSelect(footprint.lot, start, end))
        .on('keydown', (event: KeyboardEvent, { footprint, start, end }) => {
          if (event.key !== 'Enter' && event.key !== ' ') return;
          event.preventDefault();
          onSelect(footprint.lot, start, end);
        });
      const predecessors = new Map<string, Footprint[]>();
      const byEnd = new Map(marks.map(({ end, footprint }) => [`${end}/${footprint.lot}`, footprint]));
      for (const { from, to } of links) {
        const source = byEnd.get(from);
        if (!source || !starts.has(to)) continue;
        const incoming = predecessors.get(to) ?? [];
        incoming.push(source);
        predecessors.set(to, incoming);
      }
      const overlays = group.append('g').attr('pointer-events', 'none').attr('aria-hidden', 'true');
      for (const [i, mark] of marks.entries()) {
        const incoming = predecessors.get(mark.footprint.key) ?? [];
        if (incoming.length < 2) continue;
        const clip = `chronicles-merge-${i}`;
        const overlay = overlays
          .append('g')
          .attr('class', 'parcel-merge')
          .attr('data-lot', mark.footprint.lot)
          .attr('data-start', mark.start)
          .attr('data-end', mark.end)
          .attr('transform', `translate(0,${periodRows[mark.index].top})`);
        overlay.append('clipPath').attr('id', clip).append('path').attr('d', path(mark.footprint.shape));
        overlay
          .append('g')
          .attr('clip-path', `url(#${clip})`)
          .selectAll('path')
          .data(incoming)
          .join('path')
          .attr('d', (source) => path(source.shape));
      }
      nodes.append('title').text((row) => footprintLabel(row, lineages.get(row.footprint.key)));
      group
        .selectAll('text.parcel-period')
        .data(periodRows)
        .join('text')
        .attr('class', 'parcel-period')
        .attr('x', plotInset)
        .attr('y', ({ top }) => top + 13)
        .text(({ period }) => periodLabel(period));
      group
        .selectAll('text.parcel-missing')
        .data(periodRows.filter(({ period }) => !period.lots.length))
        .join('text')
        .attr('class', 'parcel-missing')
        .attr('x', 84)
        .attr('y', ({ top }) => top + 13)
        .text('No mapped footprint');
      svg
        .append('g')
        .attr('class', 'parcel-highlight-overlay')
        .attr('aria-hidden', 'true')
        .attr('transform', group.attr('transform'));
      highlightParcelLinks(group.node()!);
      paintFootprintOutlines(svg.node()!);
    },
  });
}

export function renderParcelHistory(
  host: HTMLElement,
  footprints: readonly Footprint[],
  options: PlotOptions,
  onSelect: SelectFootprint,
) {
  register();
  const collection = {
    type: 'FeatureCollection' as const,
    features: footprints.map(({ key }) => ({
      type: 'Feature' as const,
      geometry: null,
      properties: { observation: key },
    })),
  };
  return new AutkPlot(host, {
    type: 'registered',
    plot: plotName,
    collection,
    attributes: { axis: ['@transform'] },
    width: 'auto',
    height: options.periods.length * (maxFootprintHeight + periodHeaderHeight + periodGap),
    margins: { left: 0, right: 0, top: 0, bottom: 0 },
    transform: { preset: 'registered', name: transformName, options: { ...options, onSelect } },
  });
}
