import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { onTestFinished } from 'vitest';

export function packageWorkspace() {
  const root = mkdtempSync(resolve(tmpdir(), 'autark-package-validation-'));
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  for (const name of ['autk-core', 'autk-map', 'autk-db', 'autk-plot', 'autk-compute', 'autk-ui', 'autk']) {
    const dir = resolve(root, name);
    mkdirSync(resolve(dir, 'dist'), { recursive: true });
    writeFileSync(
      resolve(dir, 'package.json'),
      JSON.stringify({
        name: `@urban-toolkit/${name}`,
        version: '1.0.0',
        files: ['dist'],
        types: './dist/index.d.ts',
        exports: {
          '.': { types: './dist/index.d.ts', default: './dist/index.js' },
          ...(name === 'autk-ui'
            ? {
                './dom': { types: './dist/dom.d.ts', default: './dist/dom.js' },
                './tokens.css': './dist/tokens.css',
                './styles.css': './dist/styles.css',
              }
            : {}),
          './umd': `./dist/${name}.umd.cjs`,
        },
        dependencies: {
          ...(name !== 'autk' && name !== 'autk-ui' ? { '@types/geojson': '^7946.0.16' } : {}),
          ...(name !== 'autk-core' && name !== 'autk' && name !== 'autk-ui'
            ? { '@urban-toolkit/autk-core': '1.0.0' }
            : {}),
          ...(name === 'autk-db' ? { '@duckdb/duckdb-wasm': '1.33.1-dev57.0', 'apache-arrow': '^17.0.0' } : {}),
        },
      }),
    );
    writeFileSync(resolve(dir, 'dist/index.js'), 'export {};\n');
    writeFileSync(resolve(dir, 'dist/index.d.ts'), 'export {};\n');
    writeFileSync(
      resolve(dir, 'dist', `${name}.js`),
      name === 'autk-ui' ? 'export {};' : "export * from '@urban-toolkit/autk-core';\n",
    );
    writeFileSync(
      resolve(dir, 'dist', `${name}.umd.cjs`),
      name === 'autk-ui' ? 'module.exports = {};' : "module.exports = require('@urban-toolkit/autk-core');\n",
    );
    if (name === 'autk-ui') {
      writeFileSync(resolve(dir, 'dist/dom.js'), 'export {};\n');
      writeFileSync(resolve(dir, 'dist/dom.d.ts'), 'export {};\n');
      writeFileSync(resolve(dir, 'dist/tokens.css'), ':root {}\n');
      writeFileSync(resolve(dir, 'dist/styles.css'), '.autk-panel {}\n');
    }
    if (name === 'autk-db') {
      writeFileSync(resolve(dir, 'dist/browser.js'), "export * from '@urban-toolkit/autk-core';\n");
      writeFileSync(resolve(dir, 'dist/node.js'), "export * from '@urban-toolkit/autk-core';\n");
      const duckdb = resolve(dir, 'node_modules/@duckdb/duckdb-wasm');
      mkdirSync(resolve(duckdb, 'dist'), { recursive: true });
      writeFileSync(
        resolve(duckdb, 'package.json'),
        JSON.stringify({ main: './dist/duckdb-node.cjs', dependencies: { 'apache-arrow': '^17.0.0' } }),
      );
      writeFileSync(resolve(duckdb, 'dist/duckdb-node.cjs'), '');
      for (const asset of [
        'duckdb-mvp.wasm',
        'duckdb-browser-mvp.worker.js',
        'duckdb-eh.wasm',
        'duckdb-browser-eh.worker.js',
      ]) {
        writeFileSync(resolve(dir, 'dist', asset), '');
      }
    }
  }
  return root;
}
