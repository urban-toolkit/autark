import assert from 'node:assert/strict';
import { AutkDb } from '@urban-toolkit/autk-db';
import { makeLots } from './lots.mjs';
import { previewScore } from './score-edit.mjs';

// DuckDB can rotate a closed ring on readback. Preserve winding and every edge.
function canonical(feature) {
  const [ring] = feature.geometry.coordinates;
  assert.deepEqual(ring.at(-1), ring[0]);
  const points = ring.slice(0, -1);
  const start = points.findIndex(([x, y]) => points.every(([a, b]) => x < a || (x === a && y <= b)));
  const rotated = [...points.slice(start), ...points.slice(0, start)];
  return { ...feature, geometry: { ...feature.geometry,
    coordinates: [[...rotated, rotated[0]], ...feature.geometry.coordinates.slice(1)] } };
}

const db = new AutkDb();
const read = () => db.getLayer('lots');
const lot = data => data.features.find(f => f.properties.lot === 'C');
try {
  await db.init();
  await db.loadGeojson({ geojsonObject: makeLots(), outputTableName: 'lots', sourceCrs: 'EPSG:3395' });
  const base = await read();
  const { preview, changes, completeRows } = previewScore(base, { id: lot(base).autkId, score: 0.8 });
  assert.equal(lot(preview).properties.compute.score, 0.8);
  assert.equal(lot(base).properties.compute.score, 0.4);
  assert.equal(lot(await read()).properties.compute.score, 0.4);

  // Application policy: only --save writes to this disposable in-memory database.
  if (process.argv.includes('--save') && completeRows.features.length) {
    if (process.argv.includes('--full')) {
      const keys = base.features.map(f => f.properties.lot);
      assert.ok(keys.every(Boolean) && new Set(keys).size === keys.length);
      assert.deepEqual(await read(), base);
      await db.updateTable({ tableName: 'lots', strategy: 'update',
        idColumn: 'properties.lot', data: completeRows });
    } else {
      assert.deepEqual(await db.patchProperties({ tableName: 'lots', changes }), { matched: 1, changed: 1 });
    }
  }
  const stored = await read();
  const expected = process.argv.includes('--save') ? preview : base;
  assert.deepEqual(stored.features.map(canonical), expected.features.map(canonical));
  console.log('C · preview: 0.8, stored:', lot(stored).properties.compute.score);
} finally {
  await db.destroy();
}
