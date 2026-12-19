import assert from 'node:assert/strict';
import { keys, makeLots } from './lots.mjs';
import { matching, parseRanges } from './ranges.mjs';
import { lotQuery } from './range-sql.mjs';
import { brushSnapshot, filterFor, selectionIntent } from './selection-intent.mjs';
import { updateVolumes } from './volume.mjs';
import { previewScore } from './score-edit.mjs';

const height = (min, max) => ({ op: 'and', terms: [{ op: 'range', field: 'height', min, max }] });
for (const invalid of [
  { op: 'and', terms: [] }, { op: 'and', terms: [{ op: 'range', field: 'unknown', min: 0, max: 1 }] },
  height(1, 0), height(0, Infinity), height(0, '1 OR TRUE'),
  { op: 'and', terms: [{ op: 'range', field: 'area', min: 1 }] },
  { op: 'and', terms: [{ op: 'range', field: 'area', min: 1, max: 5, upper: 'open' }] },
]) {
  assert.throws(() => parseRanges(invalid));
}
assert.throws(() => lotQuery({ expression: height(0, '1 OR TRUE'), fields: { height: 'number' }, nulls: 'sql' }));
const lots = makeLots();
// Deselecting a brush and dragging a rectangle containing no marks have
// different meanings. Later changes to the event cannot alter a saved request.
const event = {
  selection: [lots.features[0].autkId],
  extent: { data: {
    x: { kind: 'numeric', range: [2000, 5000] },
    y: { kind: 'numeric', range: [30, 60] },
  } },
};
const snapshot = brushSnapshot(event);
event.selection.length = 0;
event.extent.data.x.range[1] = 2500;
const resolve = (brush, scope) => filterFor(selectionIntent(brush, scope));
assert.deepEqual(keys(matching(lots, resolve(snapshot, 'sample'))), ['A']);
assert.deepEqual(keys(matching(lots, resolve(snapshot, 'all'))), ['A', 'C', 'F']);
assert.deepEqual(matching(lots, resolve(brushSnapshot(event), 'sample')), []);
assert.equal(resolve(brushSnapshot({ selection: [], extent: null }), 'all'), undefined);
assert.throws(() => brushSnapshot({ selection: [], extent: { data: {} } }));
assert.throws(() => resolve(snapshot, 'unknown'));
assert.throws(() => filterFor({ kind: 'spatial' }));

lots.features[1].properties.height = null;
const below = parseRanges(height(0, 35));
assert.deepEqual(keys(matching(lots, below)), ['A', 'E']);
assert.deepEqual(keys(matching(lots, parseRanges(height(100, 110)))), []);
const before = structuredClone(lots);
const unchanged = previewScore(lots, { id: lots.features[0].autkId, score: 0.4 });
assert.equal(unchanged.preview, lots);
assert.deepEqual(unchanged.completeRows.features, []);
assert.throws(() => previewScore(lots, { id: -1, score: 0.2 }));
assert.throws(() => previewScore(lots, { id: lots.features[0].autkId, score: 2 }));
const ids = lots.features.slice(0, 2).map(f => f.autkId);
assert.equal(await updateVolumes(lots, [], assert.fail), lots);
await assert.rejects(updateVolumes(lots, [-1], assert.fail), /Unknown/);
const result = { autkId: ids[0], properties: { compute: { volume: 100 } } };
await assert.rejects(updateVolumes(lots, ids, async () => ({ features: [result] })), /Missing/);
await assert.rejects(updateVolumes(lots, ids, async () => ({ features: [result, result] })), /Invalid/);
await assert.rejects(updateVolumes(lots, [ids[1]], async () => ({ features: [result] })), /Invalid/);
assert.deepEqual(lots, before);
console.log('Invalid inputs rejected, closed bounds and missing values checked, base unchanged.');
