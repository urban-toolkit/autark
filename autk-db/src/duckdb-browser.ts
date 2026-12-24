import * as duckdb from '@duckdb/duckdb-wasm';
import type { AutkDbInitOptions } from './interfaces';

const MODULE_TRANSFORM_CDN_HOSTS = new Set([
  'esm.sh',
  'cdn.skypack.dev',
  'esm.run',
  'ga.jspm.io',
]);

function isModuleTransformCdnHost(hostname: string): boolean {
  const normalized = hostname.toLowerCase();
  return MODULE_TRANSFORM_CDN_HOSTS.has(normalized) || normalized.endsWith('.esm.sh');
}

function buildSiblingBundles(baseUrl: string): duckdb.DuckDBBundles {
  return {
    mvp: {
      mainModule: new URL(/* @vite-ignore */ './duckdb-mvp.wasm', baseUrl).href,
      mainWorker: new URL(/* @vite-ignore */ './duckdb-browser-mvp.worker.js', baseUrl).href,
    },
    eh: {
      mainModule: new URL(/* @vite-ignore */ './duckdb-eh.wasm', baseUrl).href,
      mainWorker: new URL(/* @vite-ignore */ './duckdb-browser-eh.worker.js', baseUrl).href,
    },
  };
}

/**
 * Resolves the browser DuckDB-Wasm bundles for the current module location and options.
 *
 * Ordinary `file:`, `http:`, and `https:` deployments load sibling self-hosted worker/WASM
 * assets by default rather than silently contacting a third-party CDN. Known module-transform
 * CDNs (such as `esm.sh`) use jsDelivr unless `useCdn: false` or custom paths are provided.
 */
export function resolveBrowserBundles(
  options: AutkDbInitOptions = {},
  moduleUrl: string = import.meta.url,
): duckdb.DuckDBBundles {
  if (options.duckdbBundles) {
    return options.duckdbBundles;
  }

  if (options.assetBaseUrl !== undefined) {
    const trimmed = options.assetBaseUrl.trim();
    if (!trimmed) {
      throw new Error('AutkDb.init(): assetBaseUrl must be a non-empty URL or path.');
    }
    const originBase = (globalThis as { location?: { href?: string } }).location?.href ?? moduleUrl;
    const resolved = new URL(trimmed, originBase).href;
    const normalizedDir = resolved.endsWith('/') ? resolved : `${resolved}/`;
    return buildSiblingBundles(normalizedDir);
  }

  if (options.useCdn === true) {
    return duckdb.getJsDelivrBundles();
  }

  try {
    if (moduleUrl.startsWith('file:')) {
      return buildSiblingBundles(moduleUrl);
    }

    if (moduleUrl.startsWith('http:') || moduleUrl.startsWith('https:')) {
      const url = new URL(moduleUrl);
      if (options.useCdn !== false && isModuleTransformCdnHost(url.hostname)) {
        return duckdb.getJsDelivrBundles();
      }
      return buildSiblingBundles(moduleUrl);
    }
  } catch (error) {
    if (options.useCdn === false) {
      const wrapped = new Error(
        `Unable to resolve self-hosted DuckDB-Wasm assets from "${moduleUrl}". Provide assetBaseUrl or duckdbBundles in AutkDb.init().`,
      ) as Error & { cause?: unknown };
      wrapped.cause = error;
      throw wrapped;
    }
  }

  if (options.useCdn === false) {
    throw new Error(
      `Unable to resolve self-hosted DuckDB-Wasm assets from "${moduleUrl}". Provide assetBaseUrl or duckdbBundles in AutkDb.init().`,
    );
  }

  return duckdb.getJsDelivrBundles();
}

/**
 * Loads and instantiates a browser DuckDB-Wasm database.
 *
 * @param options - Optional DuckDB asset resolution overrides.
 * @param onCreate - Optional callback given the database before it is instantiated, so the caller can terminate a start that never ends. If it throws, the worker is terminated and loading fails.
 * @returns An initialized `AsyncDuckDB` instance ready to open connections.
 * @throws If DuckDB assets cannot be resolved, the worker fails to start, or database instantiation fails.
 */
export async function loadDb(options: AutkDbInitOptions = {}, onCreate?: (db: duckdb.AsyncDuckDB) => void) {
  const bundle = await duckdb.selectBundle(resolveBrowserBundles(options));
  if (!bundle.mainModule || !bundle.mainWorker) {
    throw new Error(
      'DuckDB-Wasm bundle is missing mainModule or mainWorker. Provide valid assetBaseUrl or duckdbBundles in AutkDb.init().',
    );
  }
  const workerBlobUrl = URL.createObjectURL(
    new Blob([`importScripts(${JSON.stringify(bundle.mainWorker)});`], {
      type: 'text/javascript',
    }),
  );
  let worker: Worker | undefined;
  try {
    worker = new Worker(workerBlobUrl);
    const db = new duckdb.AsyncDuckDB(new duckdb.VoidLogger(), worker);
    onCreate?.(db);
    await db.instantiate(bundle.mainModule);
    return db;
  } catch (error) {
    worker?.terminate();
    const detail = error instanceof Error ? error.message : String(error);
    const wrapped = new Error(
      `Failed to initialize DuckDB-Wasm from ${bundle.mainModule} / ${bundle.mainWorker}: ${detail}. ` +
      'Ensure the DuckDB .wasm and .worker.js assets are served and permitted by your Content-Security-Policy, ' +
      'or pass assetBaseUrl, duckdbBundles, or { useCdn: true } to AutkDb.init().',
    ) as Error & { cause?: unknown };
    wrapped.cause = error;
    throw wrapped;
  } finally {
    URL.revokeObjectURL(workerBlobUrl);
  }
}
