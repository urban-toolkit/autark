import { galleryRedirects } from './redirects.ts';
import { autarkDbAssets } from '@urban-toolkit/autk-db/vite';
import { readdirSync } from 'node:fs';
import { relative, resolve } from 'node:path';
import { ViteDevServer, defineConfig } from 'vite';

function collectHtmlInputs(rootDir: string): Record<string, string> {
  const inputs: Record<string, string> = { index: resolve(rootDir, 'index.html') };
  const visit = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const fullPath = resolve(dir, entry.name);
      if (entry.isDirectory()) {
        visit(fullPath);
      } else if (entry.name.endsWith('.html')) {
        const key = relative(rootDir, fullPath).replace(/\.html$/, '').replace(/\\/g, '/');
        inputs[key] = fullPath;
      }
    }
  };
  visit(resolve(rootDir, 'src'));
  return inputs;
}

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

export default defineConfig({
  plugins: [
    autarkDbAssets(),
    galleryRedirects(),
    pluginWatchNodeModules([
      '@urban-toolkit/autk-core',
      '@urban-toolkit/autk-map',
      '@urban-toolkit/autk-db',
      '@urban-toolkit/autk-plot',
      '@urban-toolkit/autk-compute',
      '@urban-toolkit/autk-ui',
    ]),
  ],
  optimizeDeps: {
    // Discover DuckDB before navigation so the first data-backed example does
    // not trigger dependency re-optimization and replace the inspected page.
    include: ['@duckdb/duckdb-wasm'],
    exclude: [
      '@urban-toolkit/autk-core',
      '@urban-toolkit/autk-map',
      '@urban-toolkit/autk-db',
      '@urban-toolkit/autk-plot',
      '@urban-toolkit/autk-compute',
      '@urban-toolkit/autk-ui',
    ],
  },

  build: {
    rollupOptions: {
      input: collectHtmlInputs(import.meta.dirname),
    },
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
