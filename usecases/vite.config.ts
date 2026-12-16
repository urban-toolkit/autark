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

function urbanChroniclesLocalData(server: { middlewares: ViteDevServer['middlewares'] }) {
  // Prefer a locally prepared citywide package and fall through to the bundled data.
  server.middlewares.use(async (request, response, next) => {
    if (request.method !== 'GET' && request.method !== 'HEAD') return next();
    const pathname = request.url?.split('?')[0] ?? '';
    const file = /(?:^|\/)data\/urban-chronicles\/(manifest\.json|neighborhoods\.json\.gz|(?:(?:MN|BX|BK|QN|SI)(?:\d{2}|-unassigned)|unassigned)\/(?:index\.json|blocks\.json\.gz|shapes-\d+\.json\.gz|lots\.parquet))$/.exec(pathname)?.[1];
    if (!file) return next();
    const source = new URL(`./.cache/urban-chronicles/citywide-2011-2025/${file}`, import.meta.url);
    const details = await stat(source).catch(() => null);
    if (!details?.isFile()) return next();
    const size = details.size;
    response.setHeader('Content-Type', file.endsWith('.json') ? 'application/json' : 'application/octet-stream');
    response.setHeader('Accept-Ranges', 'bytes');
    const range = /^bytes=(\d+)-(\d*)$/.exec(request.headers.range ?? '');
    const start = range ? Number(range[1]) : 0;
    const end = range?.[2] ? Math.min(Number(range[2]), size - 1) : size - 1;
    if (start > end) {
      response.statusCode = 416;
      response.setHeader('Content-Range', `bytes */${size}`);
      return response.end();
    }
    if (range) {
      response.statusCode = 206;
      response.setHeader('Content-Range', `bytes ${start}-${end}/${size}`);
    }
    response.setHeader('Content-Length', end - start + 1);
    if (request.method === 'HEAD') return response.end();
    createReadStream(source, { start, end }).on('error', () => response.destroy()).pipe(response);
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
        'urban-chronicles': fileURLToPath(new URL('./src/urban-chronicles/main.html', import.meta.url)),
        'urban-pulse': fileURLToPath(new URL('./src/urban-pulse/main.html', import.meta.url)),
      },
    },
  },
  plugins: [
    { name: 'urban-chronicles-local-data', configureServer: urbanChroniclesLocalData, configurePreviewServer: urbanChroniclesLocalData },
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
