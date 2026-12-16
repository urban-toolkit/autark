import { fileURLToPath } from 'node:url';

const virtualId = 'virtual:autark-db-assets';
const resolvedId = '\0' + virtualId;
const assetImports = [
  ['mvpWasm', 'duckdb-mvp.wasm'],
  ['mvpWorker', 'duckdb-browser-mvp.worker.js'],
  ['ehWasm', 'duckdb-eh.wasm'],
  ['ehWorker', 'duckdb-browser-eh.worker.js'],
];

/** Exposes the installed package's DuckDB assets through Vite's URL pipeline. */
export function autarkDbAssets() {
  return {
    name: 'autark-db-assets',
    resolveId(id) {
      if (id === virtualId) return resolvedId;
    },
    load(id) {
      if (id !== resolvedId) return;
      const imports = assetImports.map(([name, file]) => {
        const path = fileURLToPath(new URL(`./dist/${file}`, import.meta.url)).replaceAll('\\', '/');
        return `import ${name} from ${JSON.stringify(`${path}?url&no-inline`)};`;
      });

      // A worker created from a blob needs absolute URLs for importScripts().
      return `${imports.join('\n')}
const absolute = (url) => new URL(url, import.meta.url).href;
export const duckdbBundles = {
  mvp: { mainModule: absolute(mvpWasm), mainWorker: absolute(mvpWorker) },
  eh: { mainModule: absolute(ehWasm), mainWorker: absolute(ehWorker) },
};`;
    },
  };
}
