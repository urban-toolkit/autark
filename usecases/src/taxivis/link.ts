import type { createSelection } from './selection';
import type { Show, Split, WorkspaceState } from './state';
import { ATTRS, HOUR, type TimeWindow } from './sql';
import { type Lookup, decode, encode } from './urlstate';

export const slug = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
export const MENUS = () => ({ show: ['auto', 'points', 'heat', 'hoods'], attr: Object.keys(ATTRS), measure: Object.keys(ATTRS), split: ['day', 'query'] });

export function createViewLink(state: WorkspaceState, { shapeAt }: ReturnType<typeof createSelection>) {
  const { S, queries, unwatch, watch } = state;
  const lookup: Lookup = {
    hoodToken: id => {
      const s = slug(S.hoodNames[id - 1] ?? '');
      return s && S.hoodNames.filter(n => slug(n) === s).length === 1 ? s : String(id);
    },
    hoodId: tok => {
      if (/^\d+$/.test(tok)) return Number(tok) >= 1 && Number(tok) <= S.hoodNames.length ? Number(tok) : null;
      const i = S.hoodNames.findIndex(n => slug(n) === tok);
      return i >= 0 ? i + 1 : null;
    },
    locate: (pt, qs) => shapeAt(pt, qs),
  };

  function encodeState() {
    return encode({
      dataset: S.dataset.id, queries, activeId: S.activeId, time: S.time, role: S.mapEndpoints,
      show: S.showMode, attr: S.histogramAttr, scatterX: S.scatterX, scatterY: S.scatterY,
      estimate: S.estimate, brush: S.brush, histogramBrush: S.histogramBrush, measure: S.measure,
      split: S.split,
    }, lookup);
  }

  function restoreState(raw: string): boolean {
    const s = raw ? decode(raw, MENUS(), lookup) : null;
    if (!s && raw.includes(';poly:')) throw new RangeError('Invalid saved region. The query was stopped.');
    if (!s) return false;
    const clamp = (w: TimeWindow): TimeWindow => {
      const start = Math.min(S.domain[1] - HOUR, Math.max(S.domain[0], w.start));
      return { start, end: Math.min(S.domain[1], Math.max(w.end, start + HOUR)) };
    };
    for (const q of queries) unwatch(q);
    queries.length = 0;
    for (const q of s.queries) queries.push(watch(q));
    S.activeId = queries.some(q => q.id === s.activeId) ? s.activeId : queries[queries.length - 1]?.id ?? 0;
    S.nextId = queries.length + 1;
    S.time = { win: clamp(s.time.win), rec: s.time.rec };
    S.mapEndpoints = s.role; S.showMode = s.show as Show; S.estimate = s.estimate;
    S.histogramAttr = s.attr; S.scatterX = s.scatterX ?? 'hour'; S.scatterY = s.scatterY ?? s.attr;
    S.brush = s.brush; S.histogramBrush = s.histogramBrush ?? null;
    S.measure = s.measure ?? 'count'; S.split = (s.split ?? 'off') as Split;
    return true;
  }

  return { lookup, encodeState, restoreState };
}
