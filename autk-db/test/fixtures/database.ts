import { afterAll, afterEach, beforeAll, vi } from 'vitest';
import { AutkDb } from '../../src';
import * as runtime from '../../src/duckdb';
import { loadDb } from '../../src/duckdb-node';

/** One real Node worker per suite. Tests that write spatial data select their own workspace. */
export function useDatabase() {
  const db = new AutkDb();
  beforeAll(async () => {
    // Bind the source entry point to the Node runtime regardless of test import order.
    const loader = vi.spyOn(runtime, 'loadDb').mockImplementation(loadDb);
    try {
      await db.init();
    } finally {
      loader.mockRestore();
    }
  }, 120_000);
  afterEach(() => vi.restoreAllMocks());
  afterAll(() => db.destroy());
  return db;
}
