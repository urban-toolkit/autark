import { createReadStream } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { type ViteDevServer, defineConfig } from 'vite';

export function pluginWatchNodeModules(modules: string[]) {
  const pattern = `/node_modules\\/(?!${modules.join('|')}).*/`;
  return {
    name: 'watch-node-modules',
    configureServer: (server: ViteDevServer): void => {
      server.watcher.options = {
        ...server.watcher.options,
        ignored: [new RegExp(pattern), '**/.git/**'],
      };
    },
  };
}

function taxiVisLocalDatasets(server: { middlewares: ViteDevServer['middlewares'] }) {
  server.middlewares.use(async (request, response, next) => {
    if (request.method !== 'GET' && request.method !== 'HEAD') return next();
    const pathname = request.url?.split('?')[0] ?? '';
    const dataset = /(?:^|\/)data\/taxivis\/(trips-2013-(?:01-10pct|02-04-week)\.csv)$/.exec(pathname)?.[1];
    if (!dataset) return next();
    const source = new URL(`./.cache/taxivis/${dataset}`, import.meta.url);
    try {
      const details = await stat(source);
      if (!details.isFile()) return next();
      response.setHeader('Content-Type', 'text/csv');
      response.setHeader('Content-Length', details.size);
      if (request.method === 'HEAD') return response.end();
      createReadStream(source).on('error', () => response.destroy()).pipe(response);
    } catch {
      next();
    }
  });
}

export default defineConfig({
  build: {
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            // Keep packages with eager cross-module initialization together before splitting other chunks by size.
            { name: 'd3', test: /[\\/]node_modules[\\/](?:d3(?:-[^\\/]+)?|internmap)[\\/]/, priority: 10 },
            { name: 'arrow', test: /[\\/]node_modules[\\/](?:apache-arrow|flatbuffers)[\\/]/, priority: 10 },
            { name: 'dependencies', test: /[\\/](?:node_modules|dist)[\\/]/, maxSize: 350_000, entriesAware: true },
          ],
        },
      },
      input: {
        index: fileURLToPath(new URL('./index.html', import.meta.url)),
        niteroi: fileURLToPath(new URL('./src/niteroi/main.html', import.meta.url)),
        provenance: fileURLToPath(new URL('./src/provenance/main.html', import.meta.url)),
        taxivis: fileURLToPath(new URL('./src/taxivis/main.html', import.meta.url)),
        shadows: fileURLToPath(new URL('./src/shadows/main.html', import.meta.url)),
        urbane: fileURLToPath(new URL('./src/urbane/main.html', import.meta.url)),
        'urban-pulse': fileURLToPath(new URL('./src/urban-pulse/main.html', import.meta.url)),
      },
    },
  },
  plugins: [
    { name: 'taxivis-local-datasets', configureServer: taxiVisLocalDatasets, configurePreviewServer: taxiVisLocalDatasets },
    {
      name: 'taxivis-duckdb-assets',
      apply: 'build',
      async generateBundle() {
        const dbModule = new URL(import.meta.resolve('@urban-toolkit/autk-db'));
        for (const variant of ['mvp', 'eh']) {
          for (const name of [`duckdb-${variant}.wasm`, `duckdb-browser-${variant}.worker.js`]) {
            this.emitFile({ type: 'asset', fileName: `assets/taxivis-db/${name}`, source: await readFile(new URL(name, dbModule)) });
          }
        }
      },
    },
    pluginWatchNodeModules([
      '@urban-toolkit/autk-core',
      '@urban-toolkit/autk-map',
      '@urban-toolkit/autk-db',
      '@urban-toolkit/autk-plot',
      '@urban-toolkit/autk-compute',
    ]),
  ],
  optimizeDeps: {
    exclude: [
      '@urban-toolkit/autk-core',
      '@urban-toolkit/autk-map',
      '@urban-toolkit/autk-db',
      '@urban-toolkit/autk-plot',
      '@urban-toolkit/autk-compute',
    ],
  },

  server: {
    fs: {
      allow: ['..'],
    },
    open: process.env.PLAYWRIGHT ? false : '/',
    cors: {
      origin: '*',
      allowedHeaders: 'Range, Content-Type, Authorization',
      exposedHeaders: 'Content-Range',
    },
  },
});
