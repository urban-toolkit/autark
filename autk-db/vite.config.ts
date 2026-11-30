import { readFileSync } from 'fs';
import { createRequire } from 'module';
import { dirname, resolve } from 'path';
import { defineConfig, type Plugin } from 'vite';
import dts from 'vite-plugin-dts';
import { writePackageDeclarations } from '../.github/scripts/package-declarations.mjs';
import { packageFormats } from '../.github/scripts/package-formats.mjs';

const require = createRequire(import.meta.url);
const duckdbDistDir = dirname(require.resolve('@duckdb/duckdb-wasm'));

function duckdbAssets(): Plugin {
  const assets = [
    'duckdb-mvp.wasm',
    'duckdb-browser-mvp.worker.js',
    'duckdb-eh.wasm',
    'duckdb-browser-eh.worker.js',
  ];

  return {
    name: 'duckdb-assets',
    generateBundle() {
      for (const fileName of assets) {
        const sourcePath = resolve(duckdbDistDir, fileName);
        let source: Buffer | string = readFileSync(sourcePath);

        if (fileName.endsWith('.worker.js')) {
          source = source.toString().replace(/\n\/\/# sourceMappingURL=.*\.map\s*$/, '\n');
        }

        this.emitFile({
          type: 'asset',
          fileName,
          source,
        });
      }
    },
  };
}

const nodeDuckDbModule = resolve(import.meta.dirname, 'src/duckdb-node.ts');
const buildTarget = process.env.AUTK_DB_TARGET === 'node' ? 'node' : 'browser';
const entry = resolve(import.meta.dirname, 'src/index.ts');

export default defineConfig({
  resolve: {
    alias: buildTarget === 'node' ? [{ find: './duckdb', replacement: nodeDuckDbModule }] : [],
  },
  // Published declarations must reference the core package, not its workspace source.
  plugins: buildTarget === 'browser'
    ? [packageFormats(import.meta.dirname), duckdbAssets(), (!process.env.AUTK_BUILD_FORMAT || process.env.AUTK_BUILD_FORMAT === 'es') && dts({ afterBuild: writePackageDeclarations })]
    : [packageFormats(import.meta.dirname)],
  build: {
    lib: {
      entry,
    },
    copyPublicDir: false,
    sourcemap: true,

  },
});
