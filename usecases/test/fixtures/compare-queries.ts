import type { sqlFixture } from './sql';

// Optional diagnostics. Keep timing thresholds out of the correctness checks.
export async function compareQueries(conn: Awaited<ReturnType<typeof sqlFixture>>['conn'], label: string, previous: string, shared: string) {
  const queries = [previous, shared];
  const samples: number[][] = [[], []];
  for (const query of queries) {
    console.log((await conn.query('EXPLAIN ANALYZE ' + query)).toArray()[0].explain_value);
  }
  for (let i = 0; i < 22; i++) {
    for (const index of i % 2 ? [1, 0] : [0, 1]) {
      const query = queries[index];
      const start = performance.now();
      await conn.query(query);
      if (i >= 2) samples[index].push(performance.now() - start);
    }
  }
  const medians = samples.map(times => {
    times.sort((a, b) => a - b);
    return (times[9] + times[10]) / 2;
  });
  console.log(label, 'previous and shared median ms', medians);
}
