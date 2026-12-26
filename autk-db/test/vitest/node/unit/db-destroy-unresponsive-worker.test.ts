import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AsyncDuckDB, AsyncDuckDBConnection } from '@duckdb/duckdb-wasm';
import type { loadDb } from '../../../../src/duckdb';

const loadDbMock = vi.hoisted(() => vi.fn<typeof loadDb>());
vi.mock('../../../../src/duckdb', () => ({ loadDb: (...args: Parameters<typeof loadDb>) => loadDbMock(...args) }));

import { AutkDb } from '../../../../src/db';

type Engine = { db: AsyncDuckDB; log: string[] };

/**
 * Stubs a DuckDB-Wasm engine whose worker logs every request it receives, in order,
 * and never answers the requests `hangs` picks.
 */
function makeEngine(hangs: (request: string) => boolean = () => false): Engine {
  const log: string[] = [];
  const ask = <T>(request: string, answer: T): Promise<T> => {
    log.push(request);
    return hangs(request) ? new Promise<T>(() => undefined) : Promise.resolve(answer);
  };
  const conn = {
    query: (sql: string) => ask(sql, { toArray: () => [], numRows: 0 }),
    close: () => ask('close', undefined),
  };
  const db = {
    connect: () => ask('connect', conn as unknown as AsyncDuckDBConnection),
    terminate: async () => { log.push('terminate'); },
  };
  return { db: db as unknown as AsyncDuckDB, log };
}

/** A rejected shutdown must fail the test just as a stalled shutdown does. */
async function expectShutdown(instance: AutkDb): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('destroy() did not finish')), 500);
  });
  try {
    await Promise.race([instance.destroy(), timeout]);
  } finally {
    clearTimeout(timer);
  }
}

afterEach(() => {
  loadDbMock.mockReset();
  vi.restoreAllMocks();
});

describe('AutkDb destroy() with a DuckDB worker that never answers', () => {
  const requests = ['connect', 'INSTALL spatial; LOAD spatial;', 'CREATE SCHEMA IF NOT EXISTS autk', 'USE autk'];

  it.each(requests)('stops at a stalled %s without sending another request', async blocked => {
    const engine = makeEngine(request => request === blocked);
    loadDbMock.mockResolvedValueOnce(engine.db);
    const instance = new AutkDb();
    const init = instance.init();
    await vi.waitFor(() => expect(engine.log).toContain(blocked));

    await expectShutdown(instance);
    await expect(init).rejects.toThrow('Database was destroyed during initialization.');
    expect(engine.log).toEqual([...requests.slice(0, requests.indexOf(blocked) + 1), 'terminate']);
  });

  it('ends a started database whose worker never answers its close', async () => {
    const engine = makeEngine((request) => request === 'close');
    loadDbMock.mockResolvedValueOnce(engine.db);

    const instance = new AutkDb();
    await instance.init();

    await expectShutdown(instance);
    expect(engine.log.slice(-2)).toEqual(['close', 'terminate']);
    expect(instance.getWorkspaces()).toEqual([]);
  });

  it('keeps a new session intact when a canceled connection replies late', async () => {
    const hung = makeEngine();
    const fresh = makeEngine();
    let finish!: (conn: AsyncDuckDBConnection) => void;
    const pending = new Promise<AsyncDuckDBConnection>(resolve => { finish = resolve; });
    const connect = vi.spyOn(hung.db, 'connect').mockReturnValueOnce(pending);
    loadDbMock.mockResolvedValueOnce(hung.db).mockResolvedValueOnce(fresh.db);

    const instance = new AutkDb();
    const init = instance.init();
    await vi.waitFor(() => expect(connect).toHaveBeenCalledOnce());
    const shutdown = expectShutdown(instance);
    await instance.init();
    await shutdown;
    await expect(init).rejects.toThrow('Database was destroyed during initialization.');

    const late = { close: vi.fn(), query: vi.fn() };
    finish(late as unknown as AsyncDuckDBConnection);
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(late.query).not.toHaveBeenCalled();
    expect(late.close).not.toHaveBeenCalled();
    expect(hung.log).toEqual(['terminate']);
    expect(fresh.log).toEqual(requests);
    expect(instance.getWorkspaces()).toEqual(['autk']);
    await instance.destroy();
    expect(fresh.log.slice(-2)).toEqual(['close', 'terminate']);
  });
});
