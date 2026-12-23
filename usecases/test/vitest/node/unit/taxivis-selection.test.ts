import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { beforeEach, test } from 'vitest';
import { NamedSelection as Selection } from '@urban-toolkit/autk-core';
import { createWorkspaceState } from '../../../../src/taxivis/state';
import { createSelection } from '../../../../src/taxivis/selection';
import * as sql from '../../../../src/taxivis/sql';
import { createEngine } from '../../../../src/taxivis/engine';
import { encode, decode } from '../../../../src/taxivis/urlstate';
import { createViewLink, MENUS } from '../../../../src/taxivis/link';

const state = createWorkspaceState({
  querySelector: (selector: string) => globalThis.document?.querySelector(selector),
} as HTMLElement);
const actions = createSelection(state);
const { exportCsv, runQueries, runMapQueries } = createEngine(state);
const { lookup: LOOKUP, restoreState } = createViewLink(state, actions);
const { S, queries, hooks, newQuery } = state;
const hoods = JSON.parse(await readFile(new URL('../../../../public/data/taxivis/neighborhoods.geojson', import.meta.url), 'utf8'));
const ring = [[-74.01, 40.74], [-74, 40.74], [-74, 40.75], [-74.01, 40.75], [-74.01, 40.74]];
const hood = id => ({ kind: 'feature', layer: sql.NEIGHBORHOODS, id });
const settle = () => new Promise(resolve => queueMicrotask(resolve));
let refreshes;

beforeEach(() => {
  queries.length = 0;
  Object.assign(S, {
    activeId: 0, nextId: 1, mapEndpoints: 'pickup', shiftDown: false,
    histogramAttr: 'duration', scatterX: 'hour', scatterY: 'duration', histogramBrush: null, brush: null, showMode: 'auto',
    domain: [1356998400, 1359676800], rawHoods: hoods, hoods,
    grid: { x0: 0, y0: 0, cw: 1, ch: 1, res: 4 },
    hoodNames: hoods.features.map(f => f.properties.name),
  });
  S.time = {
    win: { start: 1357603200, end: 1357689600 },
    rec: { days: Array(7).fill(true), hours: Array(24).fill(true) },
  };
  refreshes = [];
  hooks.refresh = async () => { refreshes.push(queries.map(q => ({ id: q.id, empty: q.sel.isEmpty }))); };
});

test('picking creates separate queries; Shift groups places and undo removes the newest addition', async () => {
  actions.toggleHood(1);
  await settle();
  actions.toggleHood(2);
  await settle();
  assert.equal(queries.length, 2);
  assert.notEqual(queries[0].sel.color, queries[1].sel.color);
  S.shiftDown = true;
  actions.addPolygon(ring);
  await settle();
  assert.equal(queries[1].sel.places.length, 2);
  actions.undo();
  await settle();
  assert.deepEqual(queries[1].sel.places, [hood(hoods.features[1].properties.id)]);
  assert.equal(refreshes.length, 4);
});

test('removing the last place refreshes once, after the query has been removed', async () => {
  actions.toggleHood(1);
  await settle();
  refreshes.length = 0;
  actions.toggleHood(1);
  await settle();
  assert.equal(queries.length, 0);
  assert.deepEqual(refreshes, [[]]);
});

test('a duplicated region query keeps its geometry and can change its match role independently', async () => {
  actions.toggleHood(1);
  const original = queries[0];
  original.role = 'pickup';
  original.ranges = { fare: [10, 50] };
  const copy = actions.duplicateQuery(original);
  copy.role = 'dropoff';
  copy.ranges!.fare[0] = 20;
  assert.deepEqual(copy.sel.places, original.sel.places);
  assert.notEqual(copy.sel.color, original.sel.color);
  assert.equal(original.role, 'pickup');
  assert.deepEqual(original.ranges.fare, [10, 50]);

  actions.toggleHood(1);
  await settle();
  assert.deepEqual(queries, [original]);
});

test('undo removes an emptied query even when it is the only query', async () => {
  actions.addPolygon(ring);
  await settle();
  refreshes.length = 0;
  actions.undo();
  await settle();
  assert.equal(queries.length, 0);
  assert.deepEqual(refreshes, [[]]);
});

test('arrows use drawn regions and undo leaves the other queries intact', async () => {
  actions.addPolygon(ring);
  await settle();
  actions.addArrow([-74.005, 40.745], [-74.002, 40.748]);
  await settle();
  assert.equal(queries.length, 2);
  const flow = queries[1].sel.flows[0];
  assert.deepEqual(flow.from, queries[0].sel.places[0]);
  assert.deepEqual(flow.to, queries[0].sel.places[0]);
  refreshes.length = 0;
  actions.undo();
  await settle();
  assert.equal(queries.length, 1);
  assert.equal(S.activeId, queries[0].id);
  assert.deepEqual(refreshes, [[{ id: queries[0].id, empty: false }]]);
});

test('SQL preserves pickup, dropoff, either-end and directional-flow semantics', () => {
  const q = { sel: new Selection('Test', '#336699'), role: 'pickup' };
  q.sel.addPlace(hood(3));
  q.sel.addPlace(hood(7));
  assert.equal(sql.regionSql(q), '"pu_nbhd" IN (3, 7)');
  q.role = 'dropoff';
  assert.equal(sql.regionSql(q), '"do_nbhd" IN (3, 7)');
  q.role = 'both';
  assert.equal(sql.regionSql(q), '("pu_nbhd" IN (3, 7) OR "do_nbhd" IN (3, 7))');
  q.sel.addFlow({ from: hood(1), to: hood(2), a: [0, 0], b: [1, 1] });
  assert.equal(sql.regionSql(q), '(("pu_nbhd" IN (3, 7) OR "do_nbhd" IN (3, 7)) OR ("pu_nbhd" IN (1) AND "do_nbhd" IN (2)))');
});

test('drawn places and flow endpoints request the correct cached region tables', () => {
  const q = { sel: new Selection('Test', '#336699'), role: 'dropoff' };
  const region = { kind: 'region', ring };
  q.sel.addPlace(region);
  q.sel.addFlow({ from: region, to: region, a: ring[0], b: ring[2] });
  const tables = sql.neededTables(q);
  assert.equal(tables.length, 2);
  const pickup = tables.find(([name]) => name.startsWith('reg_pu_'));
  const dropoff = tables.find(([name]) => name.startsWith('reg_do_'));
  assert.match(pickup[1], /ST_Point\("px", "py"\)/);
  assert.match(dropoff[1], /ST_Point\("dx", "dy"\)/);
  assert.equal(sql.regionSql(q), `((id IN (SELECT id FROM ${dropoff[0]})) OR ((id IN (SELECT id FROM ${pickup[0]})) AND (id IN (SELECT id FROM ${dropoff[0]}))))`);
});

test('a shape that crosses itself is refused, when drawn and in a link', () => {
  const bowTie = [[-74.01, 40.74], [-74, 40.75], [-74, 40.74], [-74.01, 40.75], [-74.01, 40.74]];
  assert.match(sql.regionProblem(bowTie), /self-intersect/);
  assert.equal(sql.regionProblem(ring), undefined);
  // The refusal is written to the page's status line, which a test without a page stands in for.
  const said = [];
  globalThis.document = { querySelector: () => ({ set textContent(text) { said.push(text); }, classList: { toggle() {} } }) };
  try { actions.addPolygon(bowTie); } finally { delete globalThis.document; }
  assert.equal(queries.length, 0);
  assert.match(said[0], /crosses itself/);
  actions.addPolygon(ring);
  assert.equal(queries.length, 1);
});

function view() {
  return {
    dataset: 'january', queries, activeId: S.activeId, time: S.time,
    role: 'both', show: 'heat', attr: 'duration', estimate: true,
    brush: { x0: 7, x1: 9, y0: 2, y1: 12 },
  };
}

test('map modes use the workspace endpoint choice and keep the query’s matching role', async () => {
  const query = newQuery();
  assert.equal(query.role, 'both');
  query.role = 'pickup';
  query.sel.addPlace(hood(1));
  S.mapEndpoints = 'dropoff';
  const statements: string[] = [];
  const original = S.db;
  S.db = {
    rawQuery: async ({ query: statement }: { query: string }) => {
      statements.push(statement);
      return statement.startsWith('SELECT count(*)') ? [{ n: 2 }] : [];
    },
  } as unknown as typeof S.db;
  try {
    S.showMode = 'points';
    const matches = await runQueries(() => false);
    assert.ok(matches);
    assert.match(statements.at(-1)!, /SELECT dx AS x, dy AS y, 1 AS k .*"pu_nbhd" IN/);
    statements.length = 0;
    S.showMode = 'heat';
    const heat = await runMapQueries(matches, () => false);
    assert.ok(heat);
    assert.equal(statements.length, 1);
    assert.match(statements[0], /dx.*dy/);
    assert.doesNotMatch(statements[0], /UNION ALL/);
    assert.equal(heat[0].series, matches[0].series);
    assert.equal(heat[0].count, matches[0].count);

    S.showMode = 'hoods';
    S.mapEndpoints = 'both';
    await runMapQueries(matches, () => false);
    assert.match(statements.at(-1)!, /sum\(n\).*pu_nbhd AS h.*UNION ALL.*do_nbhd AS h/);
    assert.equal(query.role, 'pickup');
  } finally {
    S.db = original;
  }
});

test('URL round trip preserves selections, arrows, colors, times, recurrence and display settings', async () => {
  const q = newQuery();
  q.sel.addPlace(hood(1));
  q.sel.addPlace({ kind: 'region', ring });
  q.role = 'both';
  S.time.rec.days[0] = false;
  S.time.rec.hours[0] = false;
  actions.addArrow([-74.005, 40.745], [-74.002, 40.748]);
  await settle();
  const text = encode(view(), LOOKUP);
  const restored = decode(text, MENUS(), LOOKUP);
  assert.ok(restored);
  assert.equal(encode(restored, LOOKUP), text);
  assert.deepEqual(restored.queries[0].sel.places, q.sel.places);
  assert.deepEqual(restored.time, S.time);
  assert.equal(restored.scatterX, 'hour');
  assert.equal(restored.scatterY, restored.attr);
  assert.deepEqual(restored.brush, view().brush);
  assert.doesNotMatch(text, /q=[^&]*;from:/);
  assert.equal(restored.queries[0].sel.color, q.sel.color);
  assert.equal(restored.queries[0].role, q.role);
  assert.deepEqual(restored.queries[1].sel.flows[0].from, restored.queries[0].sel.places[1]);
  assert.equal(restored.queries[1].sel.undo(), true);
  assert.equal(restored.queries[1].sel.isEmpty, true);
});

test('legacy basemap parameters leave the saved analysis intact', () => {
  const text = encode(view(), LOOKUP);
  const restored = decode(text + '&basemap=osm', MENUS(), LOOKUP);
  assert.ok(restored);
  assert.equal(encode(restored, LOOKUP), text);
});

test('a legacy link uses its workspace time filter for every exported query', async () => {
  const legacy = [
    'data=jan1',
    'q=pickup;color:336699;hood:1;from:2013-01-02T00:00;to:2013-01-03T00:00;days:Wed',
    'q=dropoff;color:669933;hood:2;from:2013-01-04T00:00;to:2013-01-05T00:00;days:Fri',
    'time=from:2013-01-08T00:00;to:2013-01-10T00:00;days:Tue;hours:8-9',
  ].join('&');
  assert.equal(restoreState(legacy), true);

  const statements: string[] = [];
  const original = S.db;
  S.db = { rawQuery: async ({ query }: { query: string }) => { statements.push(query); return []; } } as unknown as typeof S.db;
  try {
    await exportCsv(String);
  } finally {
    S.db = original;
  }
  assert.equal(statements.length, 2);
  assert.match(statements[0], /"pu_nbhd" IN \(1\)/);
  assert.match(statements[1], /"do_nbhd" IN \(2\)/);
  for (const statement of statements) {
    assert.match(statement, /pickup_t >= .*2013-01-08.* AND pickup_t < .*2013-01-10/);
    assert.match(statement, /dow IN \(2\) AND "hour" IN \(8, 9\)/);
  }
});

test('queries restored from a URL still refresh when their selections are edited', async () => {
  actions.addPolygon(ring);
  await settle();
  assert.equal(restoreState(encode(view(), LOOKUP)), true);
  refreshes.length = 0;
  queries[0].sel.addPlace(hood(1));
  await settle();
  assert.deepEqual(refreshes, [[{ id: queries[0].id, empty: false }]]);
});

test('workspaces restored from a snapshot can edit queries and filters independently', async () => {
  S.dataset = { id: 'jan1' } as typeof S.dataset;
  actions.addPolygon(ring);
  S.histogramAttr = 'distance';
  S.histogramBrush = [2, 4];
  const original = createViewLink(state, actions).encodeState();
  const copy = createWorkspaceState(state.root);
  const copyActions = createSelection(copy);
  const copyLink = createViewLink(copy, copyActions);
  assert.equal(copyLink.restoreState(original), true);
  assert.deepEqual(copy.queries[0].sel.places, queries[0].sel.places);
  assert.deepEqual(copy.S.histogramBrush, S.histogramBrush);
  copy.S.time.rec.days[1] = false;
  copy.S.histogramBrush = null;
  copyActions.clearQueries();
  await settle();
  assert.equal(copy.queries.length, 0);
  assert.equal(createViewLink(state, actions).encodeState(), original);
});

test('attribute ranges join the query filter', () => {
  const q = { sel: new Selection('Test', '#336699'), role: 'pickup' };
  q.sel.addPlace(hood(3));
  assert.equal(sql.querySql(q), '("pu_nbhd" IN (3))');
  q.ranges = { fare: [10, 50], fare_per_mile: [2, 1e9] };
  const where = sql.querySql(q);
  assert.ok(where.startsWith('("pu_nbhd" IN (3)) AND ('));
  assert.ok(where.includes('"fare"') && where.includes('BETWEEN 10 AND 50'));
  assert.ok(where.includes('CASE WHEN distance >= 0.1 THEN fare / distance END BETWEEN 2 AND 1000000000'));
  q.ranges = { nonsense: [1, 2] };      // an attribute the page does not know is ignored, never written into SQL
  assert.equal(sql.querySql(q), '("pu_nbhd" IN (3))');
});

test('linked plot selections filter the other views and keep context in the brushed plot', async () => {
  Object.assign(S, {
    histogramAttr: 'distance', histogramBrush: [2, 4],
    scatterX: 'fare', scatterY: 'tip', brush: { x0: 10, x1: 20, y0: 1, y1: 4 },
  });
  const statements: string[] = [];
  const original = S.db;
  S.db = {
    rawQuery: async ({ query }: { query: string }) => {
      statements.push(query);
      return query.startsWith('SELECT count(*)') ? [{ n: 0 }] : [];
    },
  } as unknown as typeof S.db;
  try {
    await runQueries(() => false);
    await exportCsv(String);
  } finally {
    S.db = original;
  }
  const [series, histogram, scatter, count, exportQuery] = statements;
  const histogramFilter = sql.histogramBrushSql(sql.ATTRS.distance, [2, 4]);
  const scatterFilter = sql.brushSql(sql.SCATTER_AXES.fare, sql.SCATTER_AXES.tip, S.brush!);
  assert.ok(series.includes(histogramFilter) && series.includes(scatterFilter));
  assert.ok(histogram.includes(scatterFilter) && !histogram.includes(histogramFilter));
  assert.ok(scatter.includes(histogramFilter) && !scatter.includes(scatterFilter));
  assert.match(scatter, /SELECT fare AS x, tip AS y/);
  for (const query of [count, exportQuery]) {
    assert.ok(query.includes(histogramFilter) && query.includes(scatterFilter));
  }
});

test('a mean series skips trips without the attribute; histograms and neighborhood counts leave out the empty bins', () => {
  assert.match(sql.seriesSql('true'), /count\(\*\) AS n/);
  assert.match(sql.seriesSql('true', 'fare_per_mile'), /avg\(CASE WHEN distance >= 0\.1 THEN fare \/ distance END\) AS n .* IS NOT NULL/);
  assert.match(sql.histogramSql(sql.ATTRS.fare_per_mile, 'true'), /IS NOT NULL/);
  assert.match(sql.hoodCountSql('true', 'dropoff'), /do_nbhd AS h.*do_nbhd > 0/);
  assert.match(sql.heatSql('true', 'pickup', { x0: 0, y0: 0, cw: 1, ch: 1, res: 4 }, true), /GROUP BY d, i, j/);
});

test('URL round trip preserves attribute ranges, the series measure, the small multiples and selected endpoints', async () => {
  const q = newQuery();
  q.sel.addPlace(hood(1));
  q.ranges = { tip: [1.5, 1e9], duration: [-1e9, 30] };
  await settle();
  const state = { ...view(), show: 'hoods', measure: 'fare_per_mile', split: 'query', role: 'pickup' as const };
  const text = encode(state, LOOKUP);
  assert.match(text, /range:tip=1\.5\.\.1000000000/);
  assert.match(text, /&measure=fare_per_mile&split=query/);
  assert.match(text, /&endpoints=pickup/);
  const restored = decode(text, MENUS(), LOOKUP);
  assert.ok(restored);
  assert.deepEqual(restored.queries[0].ranges, q.ranges);
  assert.equal(restored.measure, 'fare_per_mile');
  assert.equal(restored.split, 'query');
  assert.equal(restored.role, 'pickup');
  assert.equal(decode(text.replace('endpoints=pickup', 'role=both&end=pickup'), MENUS(), LOOKUP)?.role, 'pickup');
  assert.equal(decode(text.replace('endpoints=pickup', 'role=pickup'), MENUS(), LOOKUP)?.role, 'dropoff');
  assert.equal(restored.show, 'hoods');
  assert.equal(encode(restored, LOOKUP), text);
  // a damaged range makes the link unreadable rather than half-applied
  assert.equal(decode(text.replace('range:tip=1.5', 'range:tip=9e9'), MENUS(), LOOKUP), null);
  assert.equal(decode(text.replace('range:tip', 'range:bogus'), MENUS(), LOOKUP), null);
  // defaults are not written
  assert.doesNotMatch(encode(view(), LOOKUP), /measure=|split=|end=/);
});

test('a shared link restores independent plot axes and both brushes', () => {
  const settings = { ...view(), attr: 'distance', scatterX: 'fare', scatterY: 'tip', histogramBrush: [2, 4] as [number, number] };
  assert.equal(restoreState(encode(settings, LOOKUP)), true);
  assert.equal(S.histogramAttr, 'distance');
  assert.equal(S.scatterX, 'fare');
  assert.equal(S.scatterY, 'tip');
  assert.deepEqual(S.histogramBrush, [2, 4]);
  assert.deepEqual(S.brush, settings.brush);
});

test('a collapsed saved polygon stops restoration before replacing queries or refreshing', async () => {
  const q = newQuery();
  q.sel.addPlace({ kind: 'region', ring });
  await settle();
  refreshes.length = 0;
  const original = encode(view(), LOOKUP);
  const collapsed = original.replace(/poly:[^;&]+/, 'poly:-74,40/-73.999999,40/-74,40.000001/-74,40');
  assert.throws(() => restoreState(collapsed), /Invalid saved region/);
  await settle();
  assert.equal(encode(view(), LOOKUP), original);
  assert.deepEqual(refreshes, []);
});
