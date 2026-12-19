import assert from 'node:assert/strict';
import { AutkDb } from '@urban-toolkit/autk-db';
import { keys, makeLots, preset, sampleOf } from './lots.mjs';
import { matching } from './ranges.mjs';
import { filterFor, presetSnapshot, selectionIntent } from './selection-intent.mjs';
import { lotQuery } from './range-sql.mjs';

const lots = makeLots();
const db = new AutkDb();
try {
  await db.init();
  await db.loadGeojson({ geojsonObject: lots, outputTableName: 'lots', sourceCrs: 'EPSG:3395' });
  const sample = sampleOf(lots);
  const snapshot = presetSnapshot(sample, preset);
  const filter = filterFor(selectionIntent(snapshot, 'all'));
  const selected = await db.getLayer('lots', { filter });
  const rows = await db.rawQuery({
    query: lotQuery(filter),
    output: { type: 'RETURN_OBJECT' },
  });
  const result = rows.map(row => row.lot);
  assert.deepEqual(result, ['A', 'C', 'F']);
  assert.deepEqual(result, keys(matching(lots, filter)));
  assert.deepEqual(result, keys(selected.features));
  const queryIds = async snapshot => {
    const filter = filterFor(selectionIntent(snapshot, 'sample'));
    return keys((await db.getLayer('lots', { filter })).features);
  };
  assert.deepEqual(await queryIds(snapshot), ['A', 'C']);
  const unplotted = presetSnapshot(sample, { area: [4100, 4300], height: [40, 50] });
  assert.deepEqual(await queryIds(unplotted), []);
  const complete = await db.getLayer('lots', { filter: filterFor(selectionIntent(unplotted, 'all')) });
  assert.deepEqual(keys(complete.features), ['F']);
  assert.deepEqual(await queryIds(null), keys(lots.features));
  console.log('getLayer, rawQuery and Core agree:', result);
} finally {
  await db.destroy();
}
