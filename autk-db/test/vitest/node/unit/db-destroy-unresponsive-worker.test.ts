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

/** Stubs one loadDb call as the real one runs: it hands the engine over, then instantiates it. */
function loadsEngine(engine: Engine, instantiated: Promise<void> = Promise.resolve()): void {
  loadDbMock.mockImplementationOnce(async (_options, onCreate) => {
    onCreate?.(engine.db);
    engine.log.push('instantiate');
    await instantiated;
    return engine.db;
  });
}

/** Whether `promise` settles before a short timer, so a hang fails an assertion instead of the test's timeout. */
async function settlesSoon(promise: Promise<unknown>): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<boolean>((resolve) => { timer = setTimeout(() => resolve(false), 100); });
  try {
    return await Promise.race([promise.then(() => true, () => true), late]);
  } finally {
    clearTimeout(timer);
  }
}

afterEach(() => {
  loadDbMock.mockReset();
  vi.restoreAllMocks();
});

describe('AutkDb destroy() with a DuckDB worker that never answers', () => {
  it('ends a start whose worker never answers its first request', async () => {
    const workerTerminate = vi.fn();
    const instantiateMock = vi.fn(() => new Promise<never>(() => undefined));
    vi.stubGlobal('Worker', class MockWorker {
      terminate = workerTerminate;
    });
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:mock-worker');
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);

    vi.resetModules();
    vi.doMock('@duckdb/duckdb-wasm', () => ({
      selectBundle: vi.fn(async () => ({
        mainModule: 'mock.wasm',
        mainWorker: 'mock.worker.js',
        pthreadWorker: null,
      })),
      getJsDelivrBundles: vi.fn(() => ({})),
      VoidLogger: class VoidLogger {},
      AsyncDuckDB: class MockAsyncDuckDB {
        constructor(_logger: unknown, private readonly worker: Worker) {}
        instantiate = instantiateMock;
        async terminate() {
          this.worker.terminate();
        }
      },
    }));

    try {
      const { loadDb: loadBrowserDb } = await import('../../../../src/duckdb-browser');
      loadDbMock.mockImplementationOnce(loadBrowserDb);

      const instance = new AutkDb();
      const init = instance.init();
      await vi.waitFor(() => expect(instantiateMock).toHaveBeenCalledTimes(1));

      expect(await settlesSoon(instance.destroy())).toBe(true);
      expect(workerTerminate).toHaveBeenCalledTimes(1);
      await expect(init).rejects.toThrow('Database was destroyed during initialization.');
      expect(instance.getWorkspaces()).toEqual([]);
    } finally {
      vi.doUnmock('@duckdb/duckdb-wasm');
      vi.unstubAllGlobals();
    }
  });

  it('ends a start stuck loading the spatial extension and asks its worker nothing after', async () => {
    const engine = makeEngine((request) => request.startsWith('INSTALL spatial'));
    loadsEngine(engine);

    const instance = new AutkDb();
    const init = instance.init();
    await vi.waitFor(() => expect(engine.log).toContain('INSTALL spatial; LOAD spatial;'));

    expect(await settlesSoon(instance.destroy())).toBe(true);
    await expect(init).rejects.toThrow('Database was destroyed during initialization.');
    expect(engine.log).toEqual(['instantiate', 'connect', 'INSTALL spatial; LOAD spatial;', 'terminate']);
  });

  it('ends a started database whose worker never answers its close', async () => {
    const engine = makeEngine((request) => request === 'close');
    loadsEngine(engine);

    const instance = new AutkDb();
    await instance.init();

    expect(await settlesSoon(instance.destroy())).toBe(true);
    expect(engine.log.slice(-2)).toEqual(['close', 'terminate']);
    expect(instance.getWorkspaces()).toEqual([]);
  });

  it('starts a fresh database after destroy() ends a hung start, which then cannot touch it', async () => {
    const hung = makeEngine();
    const fresh = makeEngine();
    let finishHungLoad!: () => void;
    loadsEngine(hung, new Promise<void>((resolve) => { finishHungLoad = resolve; }));
    loadsEngine(fresh);

    const instance = new AutkDb();
    const hungInit = instance.init();
    await vi.waitFor(() => expect(hung.log).toContain('instantiate'));
    expect(await settlesSoon(instance.destroy())).toBe(true);
    await expect(hungInit).rejects.toThrow('Database was destroyed during initialization.');

    expect(await settlesSoon(instance.init())).toBe(true);
    expect(loadDbMock).toHaveBeenCalledTimes(2);
    expect(instance.getWorkspaces()).toEqual(['autk']);

    // The hung start's load returns at last: it must not touch the fresh database.
    finishHungLoad();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(hung.log).toEqual(['instantiate', 'terminate']);
    expect(fresh.log).not.toContain('close');
    expect(fresh.log).not.toContain('terminate');
    expect(instance.getWorkspaces()).toEqual(['autk']);

    await instance.destroy();
    expect(fresh.log.slice(-2)).toEqual(['close', 'terminate']);
  });
});
