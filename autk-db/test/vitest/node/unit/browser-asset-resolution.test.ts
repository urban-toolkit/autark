import { afterEach, describe, expect, it, vi } from 'vitest';
import { resolveBrowserBundles } from '../../../../src/duckdb-browser';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('browser DuckDB asset resolution (R9)', () => {
  it('uses sibling assets on localhost and file URLs', () => {
    const local = resolveBrowserBundles({}, 'http://localhost:5173/node_modules/@urban-toolkit/autk-db/dist/browser.js');
    expect(local.eh.mainModule).toBe('http://localhost:5173/node_modules/@urban-toolkit/autk-db/dist/duckdb-eh.wasm');
    expect(local.eh.mainWorker).toBe('http://localhost:5173/node_modules/@urban-toolkit/autk-db/dist/duckdb-browser-eh.worker.js');

    const file = resolveBrowserBundles({}, 'file:///app/dist/browser.js');
    expect(file.mvp.mainModule).toBe('file:///app/dist/duckdb-mvp.wasm');
  });

  it('defaults to sibling self-hosted assets on ordinary production HTTPS hosts instead of jsDelivr', () => {
    const prod = resolveBrowserBundles({}, 'https://analytics.city.gov/assets/autk-db/browser.js');
    expect(prod.eh.mainModule).toBe('https://analytics.city.gov/assets/autk-db/duckdb-eh.wasm');
    expect(prod.eh.mainWorker).toBe('https://analytics.city.gov/assets/autk-db/duckdb-browser-eh.worker.js');
    expect(prod.mvp.mainModule).not.toContain('jsdelivr');
  });

  it('supports custom absolute and relative assetBaseUrl paths', () => {
    const abs = resolveBrowserBundles(
      { assetBaseUrl: 'https://static.city.gov/duckdb' },
      'https://analytics.city.gov/assets/browser.js',
    );
    expect(abs.eh.mainModule).toBe('https://static.city.gov/duckdb/duckdb-eh.wasm');
    expect(abs.eh.mainWorker).toBe('https://static.city.gov/duckdb/duckdb-browser-eh.worker.js');

    vi.stubGlobal('location', { href: 'https://analytics.city.gov/dashboard/index.html' });
    const rel = resolveBrowserBundles(
      { assetBaseUrl: '/vendor/duckdb/' },
      'https://analytics.city.gov/assets/browser.js',
    );
    expect(rel.mvp.mainModule).toBe('https://analytics.city.gov/vendor/duckdb/duckdb-mvp.wasm');

    expect(() => resolveBrowserBundles({ assetBaseUrl: '   ' }, 'https://analytics.city.gov/browser.js')).toThrow(
      'assetBaseUrl must be a non-empty URL or path',
    );
  });

  it('uses explicit duckdbBundles with highest precedence', () => {
    const custom = {
      mvp: { mainModule: 'https://custom.local/mvp.wasm', mainWorker: 'https://custom.local/mvp.worker.js' },
      eh: { mainModule: 'https://custom.local/eh.wasm', mainWorker: 'https://custom.local/eh.worker.js' },
    };
    const resolved = resolveBrowserBundles(
      { duckdbBundles: custom, assetBaseUrl: 'https://ignored.local', useCdn: true },
      'https://esm.sh/@urban-toolkit/autk-db',
    );
    expect(resolved).toBe(custom);
  });

  it('uses jsDelivr automatically only for known module-transform CDNs or when useCdn: true', () => {
    for (const cdnUrl of [
      'https://esm.sh/@urban-toolkit/autk-db@5.0.0',
      'https://cdn.skypack.dev/@urban-toolkit/autk-db',
      'https://esm.run/@urban-toolkit/autk-db',
    ]) {
      const bundles = resolveBrowserBundles({}, cdnUrl);
      expect(bundles.eh.mainModule).toContain('jsdelivr');
    }

    const optOut = resolveBrowserBundles({ useCdn: false }, 'https://esm.sh/@urban-toolkit/autk-db/dist/browser.js');
    expect(optOut.eh.mainModule).toBe('https://esm.sh/@urban-toolkit/autk-db/dist/duckdb-eh.wasm');

    const optIn = resolveBrowserBundles({ useCdn: true }, 'https://analytics.city.gov/assets/browser.js');
    expect(optIn.eh.mainModule).toContain('jsdelivr');
  });

  it('throws an actionable error for non-HTTP(S) module URLs when useCdn is false', () => {
    expect(() => resolveBrowserBundles({ useCdn: false }, 'blob:https://analytics.city.gov/1234')).toThrow(
      /Provide assetBaseUrl or duckdbBundles/,
    );
  });

  it('cleans up blob URL and worker and reports an actionable error on CSP or instantiation failure', async () => {
    const revokeObjectURL = vi.fn();
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:csp-test');
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(revokeObjectURL);

    vi.stubGlobal('Worker', class CspBlockedWorker {
      constructor() {
        throw new DOMException('Blocked by Content-Security-Policy', 'SecurityError');
      }
    });

    vi.resetModules();
    vi.doMock('@duckdb/duckdb-wasm', () => ({
      selectBundle: vi.fn(async () => ({
        mainModule: 'https://analytics.city.gov/duckdb-eh.wasm',
        mainWorker: 'https://analytics.city.gov/duckdb-browser-eh.worker.js',
        pthreadWorker: null,
      })),
      getJsDelivrBundles: vi.fn(() => ({})),
      VoidLogger: class VoidLogger {},
      AsyncDuckDB: class MockAsyncDuckDB {},
    }));

    try {
      const { loadDb } = await import('../../../../src/duckdb-browser');
      await expect(loadDb()).rejects.toThrow(/Content-Security-Policy.*assetBaseUrl/);
      expect(revokeObjectURL).toHaveBeenCalledWith('blob:csp-test');
    } finally {
      vi.doUnmock('@duckdb/duckdb-wasm');
    }
  });
});
