// State and DOM lookups for one TaxiVis workspace.
import * as d3 from 'd3';
import { AutkMap } from '@urban-toolkit/autk-map';
import { AutkDb } from '@urban-toolkit/autk-db';
import type { Feature, FeatureCollection, Geometry } from 'geojson';
import { NY_WALL, PALETTE } from './config';
import { Brush, Grid, HistogramBrush, Measure, Query, Recurrence, Role, TimeWindow } from './sql';
import { NamedSelection } from '@urban-toolkit/autk-core';

export interface Meta { file: string; rate: number; scale: number; rows: number; start: string; end: string }
export interface Dataset { id: string; label: string; title: string; meta: string; window: [string, string] }
export type Show = 'auto' | 'points' | 'heat' | 'hoods';
/** Small multiples: none, one map per day in the shared window, or one map per query. */
export type Split = 'off' | 'day' | 'query';
export type TimeSel = { win: TimeWindow; rec: Recurrence };

/** What one query answers, ready to draw (src/engine.ts). */
export interface Result {
  q: (Query & { count?: number }) | null; label: string; color: string; count: number;
  mapWhere: string;
  series: [number, number][]; hist: [number, number][]; points: [number, number, number][];
  scatter: [number, number][]; heat: [number, number, number][] | null;
  /** Trips per neighborhood id, when the map shows neighborhoods (`S.showMode === 'hoods'`). */
  hoods: [number, number][] | null;
}

export const fmt = (n: number) => Math.round(n).toLocaleString('en-US');
export const rgb = (hex: string) => { const c = d3.rgb(hex); return { r: c.r, g: c.g, b: c.b, alpha: 1 }; };
export const toInput = (sec: number) => new Date(sec * 1000).toISOString().slice(0, 16);
export const fromInput = (v: string) => Date.parse(v + ':00Z') / 1000;

export function createWorkspaceState(root: HTMLElement, prefix = '') {
  const id = (name: string) => prefix + name;
  const $ = <T extends HTMLElement = HTMLElement>(selector: string) =>
    root.querySelector(selector.replace(/#([\w-]+)/g, (_, name: string) => '#' + id(name))) as T;
  const identify = (element: HTMLElement, name: string) => {
    element.id = id(name);
    element.dataset.taxiId = name;
  };
  const queries: (Query & { count?: number })[] = [];

  const S = {
    // data
    datasets: [] as Dataset[],
    dataset: undefined as unknown as Dataset,   // the one loaded; the page reloads to change it
    meta: { file: '', rate: 0.1, scale: 10, rows: 0, start: '2013-01-01', end: '2013-02-01' } as Meta,
    domain: [NY_WALL(2013, 1, 1), NY_WALL(2013, 2, 1)] as [number, number],
    hoodNames: [] as string[],                                  // neighborhood id - 1 -> name
    // what the person chose
    activeId: 0,
    nextId: 1,
    mapEndpoints: 'both' as Role,
    histogramAttr: 'duration',
    scatterX: 'hour',
    scatterY: 'duration',
    estimate: false,
    showMode: 'auto' as Show,       // trips as dots, as a heat map, dots up to POINT_LIMIT and a heat map above, or neighborhoods
    measure: 'count' as Measure,    // the time series: trips per hour, or the mean of an attribute
    split: 'off' as Split,          // small multiples
    brush: null as Brush | null,
    histogramBrush: null as HistogramBrush | null,
    time: {
      win: { start: NY_WALL(2013, 1, 8), end: NY_WALL(2013, 1, 9) },
      rec: { days: Array<boolean>(7).fill(true), hours: Array<boolean>(24).fill(true) },
    } satisfies TimeSel,           // the dataset's default window is set at startup
    stepSeconds: 86400,             // how far the time arrows move the window
    shiftDown: false,
    // the latest answers
    last: [] as Result[],
    // handles, set at startup
    db: undefined as unknown as AutkDb,
    map: undefined as unknown as AutkMap,
    hoods: undefined as unknown as FeatureCollection<Geometry>,      // neighborhoods in the map plane (EPSG:3395)
    rawHoods: undefined as unknown as FeatureCollection<Geometry>,   // the same, lon/lat, for hit tests
    grid: undefined as unknown as Grid,                              // the heat map's grid
    heatBbox: [] as number[],
  };

  const hoodFeature = new Map<number, Feature<Geometry>>();    // neighborhood id -> feature

  /** Set by main.ts, so that any module can ask for a redraw without importing it. */
  const hooks = { refresh: async () => {}, refreshMap: async () => {} };

  let refreshPending = false;
  /** Finish a selection edit and any query removal before refreshing; one action needs only one refresh. */
  function scheduleRefresh() {
    if (refreshPending) return;
    refreshPending = true;
    queueMicrotask(() => {
      refreshPending = false;
      void hooks.refresh();
    });
  }

  const setStatus = (text: string, error = false) => { const el = $('#status'); el.textContent = text; el.classList.toggle('error', error); };
  const mult = () => (S.estimate ? S.meta.scale : 1);
  const hoodId = (index: number) => Number((S.hoods.features[index].properties as Record<string, unknown> | null)?.id ?? index + 1);

  function activeQuery(): (Query & { count?: number }) | undefined { return queries.find(q => q.id === S.activeId); }

  /**
   * Any edit of a query's selection redraws the page: the selection says it changed (`events`), and this listens. Every query
   * is watched, whether it was made by a click or read from the URL.
   */
  function unwatch(q: Query) {
    q.sel.events.off('change', scheduleRefresh);
  }

  function watch(q: Query): Query {
    q.sel.events.on('change', scheduleRefresh);
    return q;
  }

  function newQuery(): Query {
    const used = new Set(queries.map(q => q.sel.color));
    const color = PALETTE.find(c => !used.has(c)) ?? PALETTE[S.nextId % PALETTE.length];
    const q = watch({ id: S.nextId++, role: 'both', sel: new NamedSelection(`Query ${S.nextId - 1}`, color) });
    queries.push(q);
    S.activeId = q.id;
    return q;
  }

  return { root, $, id, identify, S, queries, hoodFeature, hooks, scheduleRefresh, setStatus, mult, hoodId, activeQuery, unwatch, watch, newQuery };
}

export type WorkspaceState = ReturnType<typeof createWorkspaceState>;
