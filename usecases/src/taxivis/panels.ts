import type { createSelection } from './selection';
import type { Place } from '@urban-toolkit/autk-core';
// The sidebar: the query list, the controls for what a query reads and how trips show, the legend, the drawing tools, and
// the three charts. Each `render...` rebuilds one part from the state.
import * as d3 from 'd3';
import { DENSITY_COLORS, DROPOFF_COLOR, ENDPOINT_LABELS, PICKUP_COLOR } from './config';
import { fmt, type WorkspaceState } from './state';
import type { createMapView } from './mapview';
import type { createTimecard } from './timecard';
import { ATTRS, SCATTER_AXES, TimeWindow, isEmpty } from './sql';
import { Series, drawHistogramAutk, drawLinesAutk, drawScatterAutk } from './autkplot';
import type { PlotOverlay } from './autkplot';

export function createPanels(
  state: WorkspaceState,
  { syncQuerySelections }: ReturnType<typeof createSelection>,
  { hoodCounts }: ReturnType<typeof createMapView>,
  { recurrentBands, setWindow }: ReturnType<typeof createTimecard>,
) {
  const { $, S, hooks, mult, queries } = state;
  function render() {
    renderQueries();
    $('#match-label').textContent = S.estimate ? 'Estimated matching trips' : 'Matching trips';
    $('#match-count').textContent = fmt(d3.sum(S.last, result => result.count) * mult());
    $('#match-count').title = 'Sum across queries. A trip can match more than one query.';
    renderMapSummary();
    const series: Series[] = S.last.map(r => ({ color: r.color, label: r.label, values: r.series }));
    const { win } = S.time;
    const m = mult();
    const mean = S.measure !== 'count' ? ATTRS[S.measure] : undefined;
    // Every hour of the dataset. A count is zero where a query has no trips, so that gaps show on the axis; a mean has no
    // value there, and the line breaks.
    const hours = Array.from({ length: Math.round((S.domain[1] - S.domain[0]) / 3600) }, (_, i) => S.domain[0] + i * 3600);
    drawLinesAutk($('#series'), {
      series: series.map(x => {
        const by = new Map(x.values);
        return { color: x.color, values: hours.map(t => [t, mean ? (by.get(t) ?? NaN) : (by.get(t) ?? 0) * m] as [number, number]) };
      }),
      key: wallIso,
      labels: ['Pickup time', mean ? `mean ${lowerFirst(mean.label)}` : 'trips per hour'], height: 190, bottom: 56,
      xTickLabel: dayTicks(hours.length / 24),
      overlay: seriesOverlay(win),
      // the bucket keys are wall-clock timestamps; the window runs from the first hour's start to the last hour's end
      onRange: (from, to) => setWindow(Math.floor(Date.parse(from + 'Z') / 1000 / 3600) * 3600, Math.floor(Date.parse(to + 'Z') / 1000 / 3600) * 3600 + 3600),
    });
    const histogram = ATTRS[S.histogramAttr];
    const hs: Series[] = S.last.map(r => {
      const total = d3.sum(r.hist, h => h[1]) || 1;
      return { color: r.color, label: r.label, values: r.hist.map(([bin, n]) => [bin, n / total] as [number, number]) };
    });
    drawHistogramAutk($('#histogram'), {
      series: hs, bins: histogram.bins, width: histogram.width, label: histogram.label,
      brush: S.histogramBrush, onBrush: range => { S.histogramBrush = range; void hooks.refresh(); },
    });
    const x = SCATTER_AXES[S.scatterX], y = SCATTER_AXES[S.scatterY];
    const format = d3.format('.2~f');
    $('#brush-note').textContent = S.brush
      ? `${x.label} ${format(S.brush.x0)}–${format(S.brush.x1)} · ${y.label} ${format(S.brush.y0)}–${format(S.brush.y1)}`
      : 'No brush applied.';
    drawScatterAutk($('#scatter'), {
      series: S.last.map(r => ({ color: r.color, points: r.scatter })),
      xMax: x.max, xLabel: x.label, yMax: y.max, yLabel: y.label, brush: S.brush,
      onBrush: b => { S.brush = b; void hooks.refresh(); },
    });
  }

  const wallIso = (sec: number) => new Date(sec * 1000).toISOString().slice(0, 19);
  const lowerFirst = (t: string) => t.charAt(0).toLowerCase() + t.slice(1);

  /** Labels the midnight of about eight days of the hourly series ("Jan 8"); other hours get no tick. */
  function dayTicks(days: number) {
    const every = Math.max(1, Math.ceil(days / 8));
    return (key: string) => {
      if (!key.endsWith('T00:00:00')) return '';
      const day = Math.floor(Date.parse(key + 'Z') / 86400000);
      return day % every === 0 ? dateText(day * 86400) : '';
    };
  }

  /** Shade the shared time window and the hours retained by recurrence. */
  function seriesOverlay(win: TimeWindow) {
    return (o: PlotOverlay) => {
      const g = d3.select(o.layer);
      const span = (a: number, b: number) => {
        const x0 = o.x(o.rankOf(wallIso(a))), x1 = o.x(o.rankOf(wallIso(b)));
        return { x: x0, width: Math.max(1.5, x1 - x0) };
      };
      const rect = (cls: string, a: number, b: number) => {
        const r = span(a, b);
        g.append('rect').attr('class', cls).attr('x', r.x).attr('width', r.width).attr('y', 0).attr('height', o.height);
      };
      rect('window', win.start, win.end);
      for (const [a, b] of recurrentBands()) rect('band', a, b);
    };
  }

  const dateText = (sec: number) => d3.utcFormat('%b %-d')(new Date(sec * 1000));

  /** Sentinel for unbounded endpoints in existing query ranges. */
  const RANGE_MAX = 1e9;

  /** "fare $10 to $50" */
  function rangeText(key: string, [lo, hi]: [number, number]): string {
    const name = lowerFirst(ATTRS[key].label.replace(/ \(.*\)$/, ''));
    const v = (x: number) => String(+x.toFixed(2));
    if (lo <= -RANGE_MAX) return `${name} at most ${v(hi)}`;
    if (hi >= RANGE_MAX) return `${name} at least ${v(lo)}`;
    return `${name} ${v(lo)} to ${v(hi)}`;
  }

  function renderQueries() {
    syncQuerySelections();
    const el = $('#queries');
    if (!queries.length) {
      el.innerHTML = '<div class="empty">All trips in the current time window.</div>';
      return;
    }
    const focused = document.activeElement?.closest<HTMLButtonElement>('[data-match-end]');
    const focusedQuery = focused?.closest<HTMLElement>('.query')?.dataset.id;
    const matchEnd = focused?.dataset.matchEnd;
    const escapeText = (label: string) => label.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    const placeName = (place: Place) => place.kind === 'region'
      ? 'Drawn region'
      : escapeText(S.hoodNames[Number(place.id) - 1] ?? `#${place.id}`);
    el.innerHTML = queries.map((q, i) => {
      const hoodNamesOf = q.sel.places.filter(place => place.kind === 'feature').map(placeName);
      const polys = q.sel.places.filter(pl => pl.kind === 'region').length;
      const named = hoodNamesOf.length ? `${hoodNamesOf.slice(0, 3).join(', ')}${hoodNamesOf.length > 3 ? ` and ${hoodNamesOf.length - 3} more` : ''}` : '';
      const bits = [named, polys ? `${polys} drawn region${polys > 1 ? 's' : ''}` : ''].filter(Boolean).join(' + ');
      const flows = q.sel.flows.map(({ from, to }) => `${placeName(from)} (pickup) → ${placeName(to)} (dropoff)`).join(' · ');
      const ranges = Object.entries(q.ranges ?? {}).map(([k, r]) => rangeText(k, r)).join(', ');
      const places = isEmpty(q) ? 'Click a neighborhood, or draw a region or an arrow'
        : [bits, flows, ranges ? `only ${ranges}` : ''].filter(Boolean).join(' · ');
      const count = q.count === undefined || isEmpty(q) ? '' : `${fmt(q.count * mult())} trips${S.estimate ? ' (est.)' : ''}`;
      const matchControls = bits ? `<div class="query-endpoints">
          <span>Match in region</span>
          <div class="autk-toggles" role="group" aria-label="Match in region for Query ${i + 1}">
            ${(['pickup', 'dropoff'] as const).map(end => `<button type="button" data-match-end="${end}" aria-pressed="${q.role === end || q.role === 'both'}"${q.role === end ? ' disabled' : ''}>${ENDPOINT_LABELS[end]}</button>`).join('')}
          </div>
          <button type="button" class="autk-btn" data-duplicate aria-label="Duplicate Query ${i + 1}">Duplicate</button>
        </div>` : '';
      return `<div class="query${q.id === S.activeId ? ' active' : ''}" data-id="${q.id}">
        <span class="swatch" style="background:${q.sel.color}"></span><button type="button" class="name" aria-pressed="${q.id === S.activeId}">Query ${i + 1}</button>
        <span class="count">${count} <button class="x" data-remove="${q.id}" aria-label="Remove query ${i + 1}">&times;</button></span>
        <span class="places">${places}</span>${matchControls}</div>`;
    }).join('');
    if (focused && focusedQuery && matchEnd && el.ownerDocument.activeElement === el.ownerDocument.body) {
      el.querySelector<HTMLButtonElement>(`.query[data-id="${focusedQuery}"] [data-match-end="${matchEnd}"]`)?.focus({ preventScroll: true });
    }
  }

  function renderMapSummary() {
    renderHoodTop();
    renderLegend();
  }

  function renderLegend() {
    const label = ENDPOINT_LABELS[S.mapEndpoints];
    const legend = $('#legend');
    const gradient = `<i class="ramp" style="background:linear-gradient(90deg, ${DENSITY_COLORS.join(', ')})"></i>`;
    if (S.showMode === 'hoods') {
      const max = d3.max(hoodCounts.values());
      legend.innerHTML = `<span>${label} per neighborhood${S.estimate ? ' (est.)' : ''}</span>
        ${max ? `<span>0 ${gradient} ${fmt(max * mult())}</span>` : '<span>No endpoints</span>'}`;
      return;
    }
    const heat = S.showMode === 'heat' || (S.showMode === 'auto' && S.last.some(result => result.heat));
    const dots = S.showMode === 'points' || (S.showMode === 'auto' && (!heat || S.last.some(result => result.points.length)));
    legend.innerHTML = `${dots && S.mapEndpoints !== 'dropoff' ? `<span><i class="dot" style="background:${PICKUP_COLOR}"></i> Pickup</span>` : ''}
      ${dots && S.mapEndpoints !== 'pickup' ? `<span><i class="dot" style="background:${DROPOFF_COLOR}"></i> Dropoff</span>` : ''}
      ${heat ? `<span class="ramp-label">${label} density · fewer ${gradient} more</span>` : ''}`;
  }

  /** With the neighborhood map, show the busiest neighborhoods and their counts. */
  function renderHoodTop() {
    const el = $('#hood-top');
    el.hidden = S.showMode !== 'hoods';
    if (el.hidden) return;
    const top = [...hoodCounts].sort((a, b) => b[1] - a[1]).slice(0, 8);
    const total = d3.sum(hoodCounts.values()) || 1;
    const list = document.createElement('ol');
    list.className = 'hood-list';
    for (const [h, n] of top) {
      const li = document.createElement('li');
      const name = document.createElement('span');
      name.textContent = S.hoodNames[h - 1] ?? `#${h}`;
      const v = document.createElement('span');
      v.className = 'n';
      v.textContent = `${fmt(n * mult())} · ${(100 * n / total).toFixed(1)}%`;
      li.append(name, v);
      list.append(li);
    }
    const hint = document.createElement('p');
    hint.className = 'hint';
    hint.textContent = top.length
      ? 'Endpoint counts and shares across all queries. Hover a neighborhood on the map for its count.'
      : 'No endpoints in a neighborhood.';
    $('#hood-results').replaceChildren(hint, list);
  }

  return { render, renderQueries, renderLegend, renderMapSummary };
}
