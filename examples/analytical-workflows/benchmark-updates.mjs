import assert from 'node:assert/strict';
import { AutkDb } from '@urban-toolkit/autk-db';
import { applyCollectionChanges } from '@urban-toolkit/autk-core';

if (!global.gc) throw new Error('Run with node --expose-gc');
// DuckDB creates a worker that cannot inherit this main-thread flag.
process.execArgv = process.execArgv.filter(arg => arg !== "--expose-gc");
const db = new AutkDb();
const n = 1000;
const median = data => [...data].sort((a, b) => a - b)[1];
const tableName = 'points';
try {
  await db.init();
  await db.loadGeojson({ outputTableName: tableName, sourceCrs: 'EPSG:3395', geojsonObject: {
    type: 'FeatureCollection',
    features: Array.from({ length: n }, (_, i) => ({
      type: 'Feature', geometry: { type: 'Point', coordinates: [i, i] },
      properties: { key: i, compute: { score: 0, sun: 3 } },
    })),
  } });
  for (const count of [1, n / 100, n]) {
    const measurements = [];
    for (let trial = 0; trial < 4; trial++) {
      for (const method of ['complete', 'patch']) {
        const base = await db.getLayer(tableName);
        const changes = base.features.slice(0, count).map(f => ({
          op: 'set', id: f.autkId, path: ['compute', 'score'], value: method === 'complete' ? 1 : 0,
        }));
        const expected = applyCollectionChanges(base, changes).collection;
        const data = { type: 'FeatureCollection', features: expected.features.slice(0, count) };
        const bytes = Buffer.byteLength(JSON.stringify(method === 'complete' ? data : changes));
        global.gc();
        const heap = process.memoryUsage().heapUsed;
        const start = performance.now();
        const result = method === 'complete'
          ? await db.updateTable({ tableName, strategy: 'update', idColumn: 'properties.key', data })
          : await db.patchProperties({ tableName, changes });
        const ms = performance.now() - start;
        const delta = process.memoryUsage().heapUsed - heap;
        if (method === 'patch') assert.deepEqual(result, { matched: count, changed: count });
        const actual = await db.getLayer(tableName);
        assert.deepEqual(actual.features, expected.features);
        if (trial) measurements.push({ method, ms, delta, bytes });
      }
    }
    for (const method of ['complete', 'patch']) {
      const rows = measurements.filter(row => row.method === method);
      console.log({ count, method, bytes: rows[0].bytes, ms: +median(rows.map(r => r.ms)).toFixed(2),
        heapKiB: Math.round(median(rows.map(r => r.delta)) / 1024) });
    }
  }
} finally {
  await db.destroy();
}
