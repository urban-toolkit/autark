// Making queries: neighborhood picks, drawn regions and arrows, undo, clear. A query holds an autk-core `NamedSelection`
// (places and arrows), so these functions only edit it; the selection reports the change and the page redraws (state.ts, `watch`).
import type { LonLat, Place } from '@urban-toolkit/autk-core';
import { pointInGeometry, pointInRing } from '@urban-toolkit/autk-core';
import type { WorkspaceState } from './state';
import { NEIGHBORHOODS, Query, isEmpty, regionProblem } from './sql';

export function createSelection(state: WorkspaceState) {
  const { S, activeQuery, hoodId, newQuery, queries, scheduleRefresh, setStatus, unwatch } = state;
  // TaxiVis style: every region you make is its own query, with its own color, so the charts can compare them.
  // Hold Shift to add to the active query instead (a union), as the paper's "group".

  /** The query a new place goes to: the active one if Shift is held or it is still empty, else a fresh one. */
  function targetQuery(): Query {
    const active = activeQuery();
    if (active && (S.shiftDown || isEmpty(active))) return active;
    return newQuery();
  }

  /** Keep the map editor on the same selections as the query list and SQL engine. */
  function syncQuerySelections() {
    const map = S.map;
    const current = new Set(queries.map(q => q.sel));
    for (const selection of [...map.namedSelections]) {
      if (!current.has(selection)) map.removeNamedSelection(selection);
    }
    for (const selection of current) {
      if (!map.namedSelections.includes(selection)) map.addNamedSelection(selection, false);
    }
    map.setActiveNamedSelection(activeQuery()?.sel ?? null);
  }

  function removeQuery(q: Query) {
    const index = queries.indexOf(q);
    if (index < 0) return;
    unwatch(q);
    queries.splice(index, 1);
    if (!queries.some(x => x.id === S.activeId)) S.activeId = queries[queries.length - 1]?.id ?? 0;
    scheduleRefresh();
  }

  /** A neighborhood as a place of the selection: a feature of the `neighborhoods` layer. */
  const hood = (id: number): Place => ({ kind: 'feature', layer: NEIGHBORHOODS, id });

  function toggleHood(index: number) {
    const place = hood(hoodId(index));
    // Picking a neighborhood that already belongs to a query takes it out again.
    const active = activeQuery();
    const activeHolder = active?.sel.hasPlace(place) ? active : undefined;
    const holder = activeHolder ?? (S.shiftDown ? undefined : queries.find(q => q.sel.hasPlace(place)));
    if (holder) {
      holder.sel.removePlace(place);
      if (isEmpty(holder)) removeQuery(holder);
    } else {
      targetQuery().sel.addPlace(place);
    }
  }

  function addPolygon(ring: LonLat[]) {
    const problem = regionProblem(ring);
    if (problem) {
      setStatus(problem.includes('self-intersect')
        ? 'That shape crosses itself. Draw it again without crossing lines.'
        : 'That shape cannot be saved at this precision. Draw a larger region.', true);
      return;
    }
    targetQuery().sel.addPlace({ kind: 'region', ring });
  }

  /** What is at a map position: a region drawn in any query (the newest on top), else a neighborhood. */
  function shapeAt(pt: LonLat, among: Query[] = queries): Place | null {
    for (const q of [...among].reverse()) {
      for (const p of [...q.sel.places].reverse()) {
        if (p.kind === 'region' && pointInRing(pt, p.ring)) return p;
      }
    }
    const i = S.rawHoods.features.findIndex(f => pointInGeometry(pt, f.geometry));
    return i >= 0 ? hood(Number((S.rawHoods.features[i].properties as Record<string, unknown> | null)?.id ?? i + 1)) : null;
  }

  function addArrow(a: LonLat, b: LonLat) {
    const from = shapeAt(a), to = shapeAt(b);
    if (!from || !to) { setStatus('An arrow must start in one place and end in another: a neighborhood or a region you drew.', true); return; }
    targetQuery().sel.addFlow({ from, to, a, b });
  }

  function undo() {
    const q = activeQuery();
    if (!q) return;
    if (S.map?.namedSelections.includes(q.sel)) {
      S.map.undoNamedSelection(q.sel);
    } else if (q.sel.undo() && isEmpty(q)) {
      removeQuery(q);
    }
  }

  function duplicateQuery(query: Query) {
    const copy = newQuery();
    copy.role = query.role;
    if (query.ranges) copy.ranges = structuredClone(query.ranges);
    for (const place of query.sel.places) copy.sel.addPlace(place);
    for (const flow of query.sel.flows) copy.sel.addFlow(flow);
    scheduleRefresh();
    return copy;
  }

  function clearQueries() {
    for (const q of queries) unwatch(q);
    queries.length = 0; S.activeId = 0;
    scheduleRefresh();
  }

  return { syncQuerySelections, removeQuery, duplicateQuery, toggleHood, addPolygon, shapeAt, addArrow, undo, clearQueries };
}
