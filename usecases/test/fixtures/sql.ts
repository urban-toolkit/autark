import { createRequire } from 'node:module';
import duckdb from '@duckdb/duckdb-wasm/blocking';

// Run the applications' SQL against real local CSV and Parquet bytes.
// The application supplies SQL, so this fixture needs no Autark worker internals.
export async function sqlFixture() {
  const resolve = createRequire(import.meta.url).resolve;
  const db = await duckdb.createDuckDB({
    mvp: { mainModule: resolve('@duckdb/duckdb-wasm/dist/duckdb-mvp.wasm'),
      mainWorker: resolve('@duckdb/duckdb-wasm/dist/duckdb-node-mvp.worker.cjs') },
    eh: { mainModule: resolve('@duckdb/duckdb-wasm/dist/duckdb-eh.wasm'),
      mainWorker: resolve('@duckdb/duckdb-wasm/dist/duckdb-node-eh.worker.cjs') },
  }, new duckdb.VoidLogger(), duckdb.NODE_RUNTIME);
  await db.instantiate();
  return { db, conn: db.connect() };
}
