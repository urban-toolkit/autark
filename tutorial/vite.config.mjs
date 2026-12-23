import { autarkDbAssets } from '@urban-toolkit/autk-db/vite';
import { readFile, readdir } from 'node:fs/promises';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

const modules = [
  '@urban-toolkit/autk',
  '@urban-toolkit/autk-core',
  '@urban-toolkit/autk-map',
  '@urban-toolkit/autk-db',
  '@urban-toolkit/autk-plot',
  '@urban-toolkit/autk-compute',
];

const root = fileURLToPath(new URL('.', import.meta.url));
const chapters = ['index', 'formats', 'db', 'map', 'plot', 'compute', 'urbane'];
const dataDirectory = resolve(root, 'data');

function notebookData() {
  return {
    name: 'autark-tutorial-data',
    apply: 'build',
    async generateBundle() {
      for (const entry of await readdir(dataDirectory, { recursive: true, withFileTypes: true })) {
        if (!entry.isFile() || entry.name.startsWith('.')) continue;
        const file = join(entry.parentPath, entry.name);
        const fileName = relative(root, file).split('\\').join('/');
        this.emitFile({ type: 'asset', fileName, source: await readFile(file) });
      }
    },
  };
}

// Resolve and watch workspace builds just like gallery and usecases, without a new workspace.
export default defineConfig({
  root,
  build: {
    rolldownOptions: {
      input: Object.fromEntries(chapters.map(chapter => [chapter, resolve(root, `${chapter}.html`)])),
    },
  },
  cacheDir: 'node_modules/.vite',
  plugins: [autarkDbAssets(), notebookData(), {
    name: 'watch-workspace-packages',
    configureServer(server) {
      server.watcher.options = {
        ...server.watcher.options,
        ignored: [new RegExp(`/node_modules\\/(?!${modules.join('|')}).*/`), '**/.git/**'],
      };
    },
  }],
  optimizeDeps: { exclude: modules },
  server: {
    fs: { allow: [fileURLToPath(new URL('..', import.meta.url))] },
    // A workspace rebuild must not restart the walkthrough while it loads Manhattan.
    ...(process.env.PLAYWRIGHT ? { open: false, hmr: false } : { open: '/' }),
  },
});
