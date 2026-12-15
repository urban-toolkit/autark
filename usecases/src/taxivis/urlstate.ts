// The view's state in the URL hash, written so a person can read it:
//   #q=pickup;color:336699;hood:midtown,chelsea&time=from:2013-01-08T00:00;to:2013-01-09T00:00;days:Mon-Fri;hours:7-9&show=heat
// One `q` per query (its parts are separated by `;`), followed by the shared time filter and display settings.
import { NamedSelection } from '@urban-toolkit/autk-core';
import type { Place } from '@urban-toolkit/autk-core';
import { ATTRS, NEIGHBORHOODS, regionProblem } from './sql';
import type { Brush, HistogramBrush, Query, Ranges, Recurrence, Role, TimeWindow } from './sql';

export interface ViewState {
  /** The dataset id; the page reads it before loading anything (main.ts), so decode() only passes it along. */
  dataset: string;
  queries: Query[];
  activeId: number;
  /** Time window and recurrence for the whole workspace. */
  time: { win: TimeWindow; rec: Recurrence };
  /** Endpoints shown on the map. Each saved query carries its own matching role. */
  role: Role;
  show: string;
  attr: string;
  scatterX?: string;
  scatterY?: string;
  histogramBrush?: HistogramBrush | null;
  estimate: boolean;
  brush: Brush | null;
  /** The time series: `count` (the default), or an attribute whose hourly mean it shows. */
  measure?: string;
  /** Small multiples: `off` (the default), `day` or `query`. */
  split?: string;
}

/** What the URL cannot know by itself: neighborhood names, and what lies at a map position (to rebuild an arrow's ends). */
export interface Lookup {
  hoodToken: (id: number) => string;
  hoodId: (token: string) => number | null;
  locate: (pt: [number, number], queries: Query[]) => Place | null;
}

type Pt = [number, number];
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const ROLES: Role[] = ['pickup', 'dropoff', 'both'];
const r5 = (v: number) => String(Math.round(v * 1e5) / 1e5);
const ptText = (p: Pt) => `${r5(p[0])},${r5(p[1])}`;
const stamp = (sec: number) => new Date(sec * 1000).toISOString().slice(0, 16);
const unstamp = (v: string) => Date.parse(v + ':00Z') / 1000;

/** "Mon-Fri,Sun" or "7-9,16-18" for the true runs of a list of flags. */
function runsText(flags: boolean[], name: (i: number) => string): string {
  const out: string[] = [];
  for (let i = 0; i < flags.length; i++) {
    if (!flags[i]) continue;
    let j = i;
    while (j + 1 < flags.length && flags[j + 1]) j++;
    out.push(j === i ? name(i) : `${name(i)}-${name(j)}`);
    i = j;
  }
  return out.join(',') || 'none';
}

/** The flags that a runs text names, or null if it is not one. `names` are the labels a run's ends may use. */
function parseRuns(text: string, size: number, index: (token: string) => number): boolean[] | null {
  const flags = Array<boolean>(size).fill(false);
  if (text === 'none') return flags;
  for (const part of text.split(',')) {
    const [a, b = a] = part.split('-');
    const i = index(a), j = index(b);
    if (!(i >= 0 && j >= i && j < size)) return null;
    for (let k = i; k <= j; k++) flags[k] = true;
  }
  return flags;
}
const dayIndex = (t: string) => DAYS.indexOf(t);
const hourIndex = (t: string) => (/^\d{1,2}$/.test(t) ? Number(t) : -1);

function timeParts(win: TimeWindow, rec: Recurrence): string[] {
  const parts = [`from:${stamp(win.start)}`, `to:${stamp(win.end)}`];
  if (!rec.days.every(Boolean)) parts.push(`days:${runsText(rec.days, i => DAYS[i])}`);
  if (!rec.hours.every(Boolean)) parts.push(`hours:${runsText(rec.hours, String)}`);
  return parts;
}

function queryText(q: Query, lookup: Lookup): string {
  const parts: string[] = [q.role, `color:${q.sel.color.slice(1)}`];
  const hoods = q.sel.places.flatMap(p => (p.kind === 'feature' ? [lookup.hoodToken(Number(p.id))] : []));
  if (hoods.length) parts.push(`hood:${hoods.join(',')}`);
  for (const p of q.sel.places) if (p.kind === 'region') parts.push(`poly:${p.ring.map(ptText).join('/')}`);
  for (const f of q.sel.flows) parts.push(`arrow:${ptText(f.a)}/${ptText(f.b)}`);
  for (const [k, [lo, hi]] of Object.entries(q.ranges ?? {})) parts.push(`range:${k}=${r5(lo)}..${r5(hi)}`);
  return parts.join(';');
}

export function encode(s: ViewState, lookup: Lookup): string {
  const out: string[] = [`data=${s.dataset}`, ...s.queries.map(q => `q=${queryText(q, lookup)}`)];
  const active = s.queries.findIndex(q => q.id === s.activeId);
  if (active >= 0) out.push(`active=${active + 1}`);
  out.push(`time=${timeParts(s.time.win, s.time.rec).join(';')}`);
  out.push(`endpoints=${s.role}`, `show=${s.show}`, `attr=${s.attr}`);
  if (s.estimate) out.push('estimate=1');
  if (s.scatterX && s.scatterX !== 'hour') out.push(`scatterX=${s.scatterX}`);
  if (s.scatterY && s.scatterY !== s.attr) out.push(`scatterY=${s.scatterY}`);
  if (s.histogramBrush) out.push(`histBrush=${s.histogramBrush.join(',')}`);
  if (s.brush) out.push(`brush=${[s.brush.x0, s.brush.x1, s.brush.y0, s.brush.y1].map(r5).join(',')}`);
  if (s.measure && s.measure !== 'count') out.push(`measure=${s.measure}`);
  if (s.split && s.split !== 'off') out.push(`split=${s.split}`);
  return out.join('&');
}

const num = (t: string) => (t.trim() !== '' && Number.isFinite(Number(t)) ? Number(t) : null);
function parsePt(t: string): Pt | null {
  const [a, b, ...rest] = t.split(',').map(num);
  return a !== null && b !== null && a !== undefined && b !== undefined && !rest.length ? [a, b] : null;
}

/** The time fields of a `;`-separated list: [window, recurrence], or null. Missing days or hours mean all of them. */
function parseTime(fields: Map<string, string>): { win: TimeWindow; rec: Recurrence } | null {
  const from = unstamp(fields.get('from') ?? ''), to = unstamp(fields.get('to') ?? '');
  if (!Number.isFinite(from) || !Number.isFinite(to) || to <= from) return null;
  const days = fields.has('days') ? parseRuns(fields.get('days')!, 7, dayIndex) : Array<boolean>(7).fill(true);
  const hours = fields.has('hours') ? parseRuns(fields.get('hours')!, 24, hourIndex) : Array<boolean>(24).fill(true);
  return days && hours ? { win: { start: from, end: to }, rec: { days, hours } } : null;
}

/** The state a hash holds, or null if it is missing or damaged. `allowed` lists the valid values of the menu settings. */
export function decode(text: string, allowed: { show: string[]; attr: string[]; measure?: string[]; split?: string[] }, lookup: Lookup): ViewState | null {
  try {
    const params = text.split('&').map(p => { const i = p.indexOf('='); return i < 0 ? [p, ''] : [p.slice(0, i), p.slice(i + 1)]; });
    const get = (k: string) => params.find(p => p[0] === k)?.[1];
    const fieldsOf = (value: string) => {
      const [first, ...rest] = value.split(';');
      const m = new Map<string, string>();
      for (const part of rest) { const i = part.indexOf(':'); if (i > 0) m.set(part.slice(0, i), part.slice(i + 1)); }
      return { first, fields: m, all: rest };
    };
    const t = parseTime(fieldsOf('x;' + (get('time') ?? '')).fields);
    if (!t) return null;
    const queries: Query[] = [];
    for (const [, value] of params.filter(p => p[0] === 'q').slice(0, 50)) {
      const { first, fields, all } = fieldsOf(value);
      // Earlier links also included time fields in each query. The top-level filter applies to all queries now.
      if (!ROLES.includes(first as Role) || !/^[0-9a-f]{6}$/i.test(fields.get('color') ?? '')) return null;
      // A query's selection is rebuilt place by place, as when it was made.
      const sel = new NamedSelection(`Query ${queries.length + 1}`, '#' + fields.get('color'));
      for (const tok of (fields.get('hood') ?? '').split(',').filter(Boolean)) {
        const id = lookup.hoodId(tok);
        if (id === null) return null;
        sel.addPlace({ kind: 'feature', layer: NEIGHBORHOODS, id });
      }
      const ranges: Ranges = {};
      for (const part of all) {
        const i = part.indexOf(':');
        const kind = part.slice(0, i), body = part.slice(i + 1);
        if (kind === 'range') {
          const m = /^([a-z_]+)=(-?[\d.]+)\.\.(-?[\d.]+)$/.exec(body);
          const lo = m ? num(m[2]) : null, hi = m ? num(m[3]) : null;
          if (!m || !allowed.attr.includes(m[1]) || lo === null || hi === null || hi < lo) return null;
          ranges[m[1]] = [lo, hi];
        }
        if (kind === 'poly') {
          const ring = body.split('/').map(parsePt);
          if (ring.length < 3 || ring.some(p => !p) || regionProblem(ring as Pt[])) return null;
          sel.addPlace({ kind: 'region', ring: ring as Pt[] });
        }
      }
      for (const part of all) {      // arrows after every region exists, so their ends can be found
        if (!part.startsWith('arrow:')) continue;
        const [a, b] = part.slice(6).split('/').map(parsePt);
        if (!a || !b) return null;
        sel.addFlow({ a, b, from: { kind: 'feature', layer: NEIGHBORHOODS, id: 0 }, to: { kind: 'feature', layer: NEIGHBORHOODS, id: 0 } });   // the ends are found below
      }
      queries.push({ id: queries.length + 1, role: first as Role, sel, ...(Object.keys(ranges).length ? { ranges } : {}) });
    }
    // an arrow's ends are whatever lies under its two points, as when it was drawn
    for (const q of queries) {
      for (const f of q.sel.flows) {
        const from = lookup.locate(f.a, queries), to = lookup.locate(f.b, queries);
        if (!from || !to) return null;
        f.from = from; f.to = to;
      }
    }
    const pick = (v: string | undefined, list: string[]) => (v !== undefined && list.includes(v) ? v : list[0]);
    const attr = pick(get('attr'), allowed.attr);
    // Old scatter links used hour of day and the histogram's attribute.
    const scatterX = pick(get('scatterX'), ['hour', ...allowed.attr]);
    const scatterY = pick(get('scatterY'), [attr, 'hour', ...allowed.attr]);
    const brushValues = get('brush')?.split(',').map(num);
    const [x0, x1, y0, y1] = brushValues ?? [];
    const brush = brushValues?.length === 4 && x0 != null && x1 != null && y0 != null && y1 != null && x0 < x1 && y0 < y1
      ? { x0, x1, y0, y1 } : null;
    const bins = get('histBrush')?.split(',').map(num);
    const [lo, hi] = bins ?? [];
    const histogramBrush: HistogramBrush | null = bins?.length === 2 && lo != null && hi != null &&
      Number.isInteger(lo) && Number.isInteger(hi) && lo >= 0 && hi >= lo && hi < (ATTRS[attr]?.bins ?? 0)
      ? [lo, hi] : null;
    const active = Number(get('active')) || queries.length;
    const show = pick(get('show'), allowed.show);
    const endpoints = get('endpoints') as Role;
    const legacyRole = get('role') as Role;
    // Older links stored a separate Neighborhoods display setting.
    const role = ROLES.includes(endpoints) ? endpoints
      : show === 'hoods' ? (get('end') === 'pickup' ? 'pickup' : 'dropoff')
      : ROLES.includes(legacyRole) ? legacyRole : 'both';
    return {
      dataset: get('data') ?? '', queries, activeId: queries[active - 1]?.id ?? 0, time: t,
      role, show, attr, scatterX, scatterY,
      estimate: get('estimate') === '1', brush, histogramBrush,
      measure: pick(get('measure'), ['count', ...(allowed.measure ?? [])]),
      split: pick(get('split'), ['off', ...(allowed.split ?? [])]),
    };
  } catch {
    return null;
  }
}
