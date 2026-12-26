import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AsyncDuckDB, AsyncDuckDBConnection } from '@duckdb/duckdb-wasm';
import type { CompactRasterPayload, RasterStore } from '../../../../src/raster-store';

type MockConn = {
  query: ReturnType<typeof vi.fn>;
  close: ReturnType<typeof vi.fn>;
};

type MockDb = {
  connect: ReturnType<typeof vi.fn>;
  terminate: ReturnType<typeof vi.fn>;
};

const loadDbMock = vi.hoisted(() => vi.fn<() => Promise<AsyncDuckDB>>());
vi.mock('../../../../src/duckdb', () => ({ loadDb: () => loadDbMock() }));

import { AutkDb } from '../../../../src/db';
import { isVectorFeatureCollection } from '../../../../src/interfaces';

function makeMockEngine(options?: { failQuery?: (sql: string) => Error | null }): { db: MockDb; conn: MockConn } {
  const conn: MockConn = {
    query: vi.fn(async (sql: string) => {
      const error = options?.failQuery?.(sql);
      if (error) throw error;
      return { toArray: () => [], numRows: 0 };
    }),
    close: vi.fn(async () => undefined),
  };
  const db: MockDb = {
    connect: vi.fn(async () => conn as unknown as AsyncDuckDBConnection),
    terminate: vi.fn(async () => undefined),
  };
  return { db, conn };
}

function makeRasterPayload(value: number): CompactRasterPayload {
  return {
    width: 1,
    height: 1,
    originalWidth: 1,
    originalHeight: 1,
    minX: 0,
    minY: 0,
    maxX: 1,
    maxY: 1,
    originX: 0,
    originY: 1,
    sourceMinX: 0,
    sourceMinY: 0,
    resX: 1,
    resY: 1,
    sourceCrs: 'EPSG:4326',
    targetCrs: 'EPSG:4326',
    bands: [{ id: 'band_1', label: 'band_1' }],
    values: { band_1: new Float32Array([value]) },
  };
}

afterEach(() => {
  loadDbMock.mockReset();
  vi.restoreAllMocks();
});

describe('AutkDb lifecycle and resource ownership (R5)', () => {
  it.each(['csv', 'json'])('releases temporary %s input when geometry column validation fails', async source => {
    const { db } = makeMockEngine();
    const files = new Set<string>();
    Object.assign(db, {
      registerFileText: async (path: string) => { files.add(path); },
      dropFile: async (path: string) => { files.delete(path); },
    });
    loadDbMock.mockResolvedValueOnce(db as unknown as AsyncDuckDB);
    const client = new AutkDb();
    await client.init();
    try {
      const params = { outputTableName: 'invalid', geometryColumns: { wktColumnName: ' ' } };
      const load = source === 'csv'
        ? client.loadCsv({ ...params, csvObject: [['wkt'], ['POINT (1 2)']] })
        : client.loadJson({ ...params, jsonObject: [{ wkt: 'POINT (1 2)' }] });
      await expect(load).rejects.toThrow(/wktColumnName/);
      expect(files.size).toBe(0);
      expect(client.getTablesMetadata()).toEqual([]);
    } finally {
      await client.destroy();
    }
  });

  it('deduplicates repeated and concurrent init() calls and supports idempotent destroy() + re-init', async () => {
    const first = makeMockEngine();
    const second = makeMockEngine();
    loadDbMock
      .mockResolvedValueOnce(first.db as unknown as AsyncDuckDB)
      .mockResolvedValueOnce(second.db as unknown as AsyncDuckDB);

    const instance = new AutkDb();
    await instance.destroy(); // Safe before init

    await Promise.all([instance.init(), instance.init()]);
    await instance.init(); // No-op when already initialized
    expect(loadDbMock).toHaveBeenCalledTimes(1);
    expect(first.db.connect).toHaveBeenCalledTimes(1);

    await instance.destroy();
    await instance.destroy(); // Idempotent
    expect(first.conn.close).toHaveBeenCalledTimes(1);
    expect(first.db.terminate).toHaveBeenCalledTimes(1);
    expect(instance.getWorkspaces()).toEqual([]);

    // Can cleanly re-initialize after destroy()
    await instance.init();
    expect(loadDbMock).toHaveBeenCalledTimes(2);
    expect(instance.getWorkspaces()).toEqual(['autk']);

    await instance.destroy();
    expect(second.conn.close).toHaveBeenCalledTimes(1);
    expect(second.db.terminate).toHaveBeenCalledTimes(1);
  });

  it('closes connection and terminates engine when spatial extension setup fails during init()', async () => {
    const failing = makeMockEngine({
      failQuery: (sql) => (sql.includes('INSTALL spatial') ? new Error('spatial download failed') : null),
    });
    const healthy = makeMockEngine();
    loadDbMock
      .mockResolvedValueOnce(failing.db as unknown as AsyncDuckDB)
      .mockResolvedValueOnce(healthy.db as unknown as AsyncDuckDB);

    const instance = new AutkDb();
    await expect(instance.init()).rejects.toThrow('spatial download failed');
    expect(failing.conn.close).toHaveBeenCalledTimes(1);
    expect(failing.db.terminate).toHaveBeenCalledTimes(1);
    expect(instance.getWorkspaces()).toEqual([]);

    // Retry succeeds cleanly without leaked state
    await instance.init();
    expect(instance.getWorkspaces()).toEqual(['autk']);
    await instance.destroy();
  });

  it('cleans up in-flight init() resources if destroy() is called before init() completes', async () => {
    const engine = makeMockEngine();
    let resolveLoad!: (db: AsyncDuckDB) => void;
    loadDbMock.mockReturnValueOnce(new Promise<AsyncDuckDB>((resolve) => { resolveLoad = resolve; }));

    const instance = new AutkDb();
    const initPromise = instance.init();
    const destroyPromise = instance.destroy();
    resolveLoad(engine.db as unknown as AsyncDuckDB);

    await expect(initPromise).rejects.toThrow('Database was destroyed during initialization.');
    await destroyPromise;
    expect(engine.db.terminate).toHaveBeenCalledTimes(1);
    expect(instance.getWorkspaces()).toEqual([]);
  });

  it('isolates compact raster payloads per AutkDb instance and clears them on destroy()', async () => {
    const engineA = makeMockEngine();
    const engineB = makeMockEngine();
    loadDbMock
      .mockResolvedValueOnce(engineA.db as unknown as AsyncDuckDB)
      .mockResolvedValueOnce(engineB.db as unknown as AsyncDuckDB);

    const dbA = new AutkDb();
    const dbB = new AutkDb();
    await dbA.init();
    await dbB.init();

    const storeA = (dbA as unknown as { rasterStore: RasterStore }).rasterStore;
    const storeB = (dbB as unknown as { rasterStore: RasterStore }).rasterStore;
    storeA.set('autk', 'temperature', makeRasterPayload(10));
    storeB.set('autk', 'temperature', makeRasterPayload(99));

    expect(storeA.get('autk', 'temperature')?.values.band_1[0]).toBe(10);
    expect(storeB.get('autk', 'temperature')?.values.band_1[0]).toBe(99);

    await dbA.destroy();
    expect(storeA.size).toBe(0);
    expect(storeB.get('autk', 'temperature')?.values.band_1[0]).toBe(99);

    await dbB.destroy();
    expect(storeB.size).toBe(0);
  });

  it('preserves workspace metadata and raster payload when removeLayer() fails in DuckDB', async () => {
    const engine = makeMockEngine({
      failQuery: (sql) => (sql.includes('DROP TABLE') ? new Error('table is locked') : null),
    });
    loadDbMock.mockResolvedValueOnce(engine.db as unknown as AsyncDuckDB);

    const instance = new AutkDb();
    await instance.init();

    const store = (instance as unknown as { rasterStore: RasterStore }).rasterStore;
    store.set('autk', 'heat', makeRasterPayload(42));
    const workspaces = (instance as unknown as { workspaces: Map<string, { tables: unknown[]; workspaceCropLayer: string | null }> }).workspaces;
    workspaces.get('autk')!.tables.push({ source: 'geotiff', type: 'raster', name: 'heat', columns: [] });
    workspaces.get('autk')!.workspaceCropLayer = 'heat';

    await expect(instance.removeLayer('heat')).rejects.toThrow('table is locked');
    expect(instance.getTablesMetadata().map((t) => t.name)).toEqual(['heat']);
    expect(workspaces.get('autk')!.workspaceCropLayer).toBe('heat');
    expect(store.get('autk', 'heat')?.values.band_1[0]).toBe(42);

    await instance.destroy();
  });

  it('rolls back workspace metadata and raster store when buildHeatmap() post-processing fails', async () => {
    const engine = makeMockEngine();
    loadDbMock.mockResolvedValueOnce(engine.db as unknown as AsyncDuckDB);

    const instance = new AutkDb();
    await instance.init();

    const store = (instance as unknown as { rasterStore: RasterStore }).rasterStore;
    const existingPayload = makeRasterPayload(7);
    store.set('autk', 'heat', existingPayload);

    vi.spyOn((instance as unknown as { buildHeatmapUseCase: { exec: (...args: unknown[]) => Promise<unknown> } }).buildHeatmapUseCase, 'exec')
      .mockImplementation(async () => {
        store.set('autk', 'heat', makeRasterPayload(88));
        return { source: 'heatmap', type: 'raster', name: 'heat', columns: [] };
      });
    vi.spyOn(instance as unknown as { refreshStoredBoundingBox: (name: string) => Promise<unknown> }, 'refreshStoredBoundingBox')
      .mockRejectedValueOnce(new Error('bbox query failed'));

    await expect(instance.buildHeatmap({
      tableJoinName: 'points',
      outputTableName: 'heat',
      near: { distance: 10 },
      grid: { rows: 2, columns: 2 },
      groupBy: [{ column: '*', aggregateFn: 'count' }],
    })).rejects.toThrow('bbox query failed');

    expect(instance.getTablesMetadata()).toEqual([]);
    expect(store.get('autk', 'heat')).toBe(existingPayload);

    await instance.destroy();
  });

  it('terminates browser worker if db.instantiate() throws', async () => {
    const terminate = vi.fn();
    const revokeObjectURL = vi.fn();
    const createObjectURL = vi.fn(() => 'blob:mock-worker');

    vi.stubGlobal('Worker', class MockWorker {
      terminate = terminate;
    });
    vi.spyOn(URL, 'createObjectURL').mockImplementation(createObjectURL);
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(revokeObjectURL);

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
        async instantiate() {
          throw new Error('wasm failed');
        }
      },
    }));

    try {
      const { loadDb: loadBrowserDb } = await import('../../../../src/duckdb-browser');
      await expect(loadBrowserDb()).rejects.toThrow('wasm failed');
      expect(terminate).toHaveBeenCalledTimes(1);
      expect(revokeObjectURL).toHaveBeenCalledTimes(1);
      expect(revokeObjectURL).toHaveBeenCalledWith('blob:mock-worker');
    } finally {
      vi.doUnmock('@duckdb/duckdb-wasm');
      vi.unstubAllGlobals();
    }
  });

  it('narrows vector vs null-geometry raster collections with isVectorFeatureCollection (R6)', () => {
    const vectorLayer = {
      type: 'FeatureCollection' as const,
      features: [{ type: 'Feature' as const, geometry: { type: 'Point' as const, coordinates: [0, 0] }, properties: {} }],
    };
    const rasterLayer = {
      type: 'FeatureCollection' as const,
      features: [{ type: 'Feature' as const, geometry: null, properties: { rasterResX: 1, rasterResY: 1 } }],
    };
    expect(isVectorFeatureCollection(vectorLayer)).toBe(true);
    expect(isVectorFeatureCollection(rasterLayer)).toBe(false);
  });
});
