// Run with node --expose-gc after building Core. Retained heap excludes temporary allocations.
import assert from 'node:assert/strict';
import { applyCollectionChanges, ensureAutkIds } from '@urban-toolkit/autk-core';

if (!global.gc) throw new Error('Run node with --expose-gc');
const base = {
  type: 'FeatureCollection',
  features: Array.from({ length: 20_000 }, (_, i) => ({
    type: 'Feature', geometry: { type: 'Point', coordinates: [i, 0] },
    properties: { name: 'lot-' + i, compute: { score: 0.4, sun: 3 } },
  })),
};
ensureAutkIds(base);

function rebuild(edits) {
  const scores = new Map(edits.map(edit => [edit.id, edit.value]));
  return { ...base, features: base.features.map(feature => {
    const { properties } = feature;
    const score = scores.get(feature.autkId) ?? properties.compute.score;
    return { ...feature, properties: { ...properties, compute: { ...properties.compute, score } } };
  }) };
}

function measure(run) {
  global.gc();
  const before = process.memoryUsage().heapUsed;
  const start = performance.now();
  const result = run();
  const ms = performance.now() - start;
  global.gc();
  const retained = process.memoryUsage().heapUsed - before;
  const copied = result.features.filter((feature, i) => feature !== base.features[i]).length;
  return { ms, retained, copied };
}

const rows = [];
for (const count of [1, 200, base.features.length]) {
  const edits = base.features.slice(0, count).map(({ autkId }) => ({
    op: 'set', id: autkId, path: ['compute', 'score'], value: 0.8,
  }));
  const apply = () => applyCollectionChanges(base, edits).collection;
  const full = () => rebuild(edits);
  assert.deepEqual(apply(), full());
  for (const [method, run] of Object.entries({ apply, full })) {
    measure(run);
    const samples = Array.from({ length: 5 }, () => measure(run));
    const median = key => samples.map(sample => sample[key]).sort((a, b) => a - b)[2];
    rows.push({ count, method, ms: median('ms').toFixed(2), retainedKiB: Math.round(median('retained') / 1024), copied: median('copied') });
  }
}
console.log(process.version, process.platform, process.arch);
console.table(rows);
