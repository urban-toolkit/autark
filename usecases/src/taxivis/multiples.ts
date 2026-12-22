import { choice, choices, Latest } from '@urban-toolkit/autk-ui';
import { button, panel, segmented } from '@urban-toolkit/autk-ui/dom';
// Small multiples (TaxiVis's time-space exploration): one small map per day in the shared window, or one per query,
// side by side over the map, with one line per map in a chart of trips by hour of the day. Every map uses the same color
// scale, so an empty map (a storm, a blackout) is really empty. The maps cover what the big map shows when they are drawn.
import * as d3 from 'd3';
import { HEAT_RAMP, MANHATTAN } from './config';
import { fmt, type Split, type WorkspaceState } from './state';
import { MAX_SLICES, type Slice, type createEngine } from './engine';
import { drawLinesAutk } from './autkplot';
import { lonLatToCrs, reprojectBounds } from '@urban-toolkit/autk-core';
import type { Grid } from './sql';
import type { Geometry, Position } from 'geojson';

const RES = 120;                          // cells along the longer side of a small map
/** Colors of the days. Blue and orange are kept, since the small maps show no dots. */
const DAY_COLORS = [...d3.schemeTableau10, ...d3.schemeDark2];

export function createComparison(state: WorkspaceState, { runMultiples }: ReturnType<typeof createEngine>) {
  const { $, S, identify, hooks, mult, setStatus } = state;
  const requests = new Latest();
  const grouping = choices({ split: choice(['day', 'query'], 'day') });

  function mountComparison() {
    const group = segmented(grouping, 'split', { label: 'Group maps', text: value => value === 'day' ? 'By day' : 'By query' });
    const close = button({ label: 'Close', title: 'Close map comparison', onClick: closeComparison });
    const toolbar = document.createElement('div');
    toolbar.className = 'actions';
    toolbar.append(group.element, close.element);
    const view = panel({ title: 'Compare maps', toolbar });
    identify(view.element, 'multiples');
    view.element.classList.add('multiples');
    view.element.hidden = true;
    const content = $('#comparison-content');
    const colors = d3.range(0, 1.01, 0.25).map(t => HEAT_RAMP(0.12 + 0.88 * t));
    $('#mm-ramp').style.background = `linear-gradient(90deg, ${colors.join(', ')})`;
    view.body.append(content);
    content.hidden = false;
    const off = grouping.onChange((next, _, options) => {
      if (options.source !== 'app') setSplit(next.split);
    });
    return {
      element: view.element,
      dispose() {
        requests.cancel();
        off();
        group.dispose();
        close.dispose();
        view.dispose();
      },
    };
  }

  /** The part of the plane (workspace CRS) the big map shows, or Manhattan when that cannot be read. */
  function viewExtent(): [number, number, number, number] {
    const c = S.map.canvas, w = c.clientWidth, h = c.clientHeight;
    const corners = [[0, 0], [w, 0], [0, h], [w, h]].map(([x, y]) => S.map.screenToLonLat(x, y));
    if (w > 0 && h > 0 && corners.every(Boolean)) {
      const pts = corners.map(p => lonLatToCrs(S.map.workspaceCrs, p![0], p![1]));
      return [d3.min(pts, p => p[0])!, d3.min(pts, p => p[1])!, d3.max(pts, p => p[0])!, d3.max(pts, p => p[1])!];
    }
    return reprojectBounds(MANHATTAN, 'EPSG:4326', S.map.workspaceCrs);
  }

  /** Show the panel, and its buttons, as `S.split` says. */
  function syncSplit() {
    const comparison = $('#multiples');
    const open = S.split !== 'off';
    const changed = comparison.dataset.split !== S.split;
    comparison.dataset.split = S.split;
    comparison.hidden = !open;
    $('.map > .autk-floating-layout').inert = open;
    if (S.split === 'off') return;
    grouping.set('split', S.split, { source: 'app' });
    $('#mm-what').textContent = S.split === 'day'
      ? 'Compare days in the shared time window for the active query. Every map shows the same area.'
      : 'Compare queries over the same time window and map area.';
    if (changed) {
      $('#mm-note').textContent = 'Preparing comparison…';
      $('#mm-grid').replaceChildren();
      $('#mm-scale').hidden = true;
      $('.mm-chart').hidden = true;
    }
  }

  function closeComparison() {
    setSplit('off');
    $('#toggle-plots-drawer').focus();
  }

  function setSplit(split: Split) {
    if (split === S.split) return;
    requests.cancel();
    S.split = split;
    syncSplit();
    void hooks.refresh();
  }

  /** Redraw the small multiples for the current queries; called after every refresh while the panel is open. */
  async function renderMultiples(refreshIsCurrent: () => boolean = () => true) {
    if (S.split === 'off') return;
    const current = requests.start();
    const stale = () => !current() || !refreshIsCurrent() || S.split === 'off';
    const [x0, y0, x1, y1] = viewExtent();
    const size = Math.max(x1 - x0, y1 - y0) / RES;
    const grid: Grid = { crs: S.map.workspaceCrs, x0, y0, cw: size, ch: size, res: RES };
    const nx = Math.ceil((x1 - x0) / size), ny = Math.ceil((y1 - y0) / size);
    const out = await runMultiples(S.split, grid, DAY_COLORS, stale);
    if (!out || stale()) return;
    const { slices, more } = out;

    const m = mult();
    const max = d3.max(slices, s => d3.max(s.cells, c => c[2])) ?? 1;
    const box = $('#mm-grid');
    box.replaceChildren(...slices.map(s => tile(s, grid, nx, ny, max, m)));
    const note = !slices.length ? 'No trips in this selection.'
      : slices.length === 1 ? S.split === 'day'
        ? 'Only one day is shown. Widen the time window to compare days.'
        : 'Only one query is shown. Add another query to compare results.'
      : '';
    $('#mm-note').textContent = [note, more ? `Showing the first ${MAX_SLICES}; ${more} more left out.` : ''].filter(Boolean).join(' ');
    $('#mm-scale').hidden = !slices.length;
    $('.mm-chart').hidden = !slices.length;
    drawLinesAutk($('#mm-lines'), {
      series: slices.map(s => ({ color: s.color, values: s.profile.map((n, h) => [h, n * m] as [number, number]) })),
      key: h => String(h).padStart(2, '0'),
      labels: ['hour of the day', 'trips'], height: 150, bottom: 36,
      xTickLabel: k => (Number(k) % 3 === 0 ? `${Number(k)}h` : ''),
    });
    if (slices.length) setStatus(`${$('#status').textContent} · ${slices.length} small map${slices.length > 1 ? 's' : ''}`);
  }

  /** One small map: a light background, the neighborhoods' outlines, the density cells, and a label. */
  function tile(s: Slice, g: Grid, nx: number, ny: number, max: number, m: number): HTMLElement {
    const fig = document.createElement('figure');
    const cap = document.createElement('figcaption');
    const sw = document.createElement('i');
    sw.style.background = s.color;
    const name = document.createElement('span');
    name.textContent = s.label;
    const n = document.createElement('span');
    n.className = 'n';
    n.textContent = `${fmt(s.count * m)} trips${S.estimate ? ' (est.)' : ''}`;
    cap.append(sw, name, n);

    const canvas = document.createElement('canvas');
    const scale = 2;                        // cell pixels, for a crisp map on high-density screens
    canvas.width = nx * scale; canvas.height = ny * scale;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#f4f4f1';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    for (const [i, j, c] of s.cells) {
      if (i >= nx || j >= ny) continue;
      ctx.fillStyle = HEAT_RAMP(0.12 + 0.88 * Math.sqrt(c / max));
      ctx.fillRect(i * scale, (ny - 1 - j) * scale, scale, scale);     // j counts from the south
    }
    ctx.strokeStyle = 'rgba(0,0,0,0.25)';
    ctx.lineWidth = 0.6;
    const px = (p: Position) => {
      const [x, y] = lonLatToCrs(S.map.workspaceCrs, p[0], p[1]);
      return [((x - g.x0) / g.cw) * scale, canvas.height - ((y - g.y0) / g.ch) * scale];
    };
    for (const f of S.rawHoods.features) for (const ring of rings(f.geometry)) {
      ctx.beginPath();
      ring.forEach((p, k) => { const [x, y] = px(p); if (k) ctx.lineTo(x, y); else ctx.moveTo(x, y); });
      ctx.stroke();
    }
    fig.append(cap, canvas);
    return fig;
  }

  function rings(g: Geometry | null): Position[][] {
    if (!g) return [];
    if (g.type === 'Polygon') return g.coordinates;
    if (g.type === 'MultiPolygon') return g.coordinates.flat();
    return [];
  }

  return { mountComparison, syncSplit, closeComparison, renderMultiples };
}
