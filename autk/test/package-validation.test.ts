import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { writeEsmDeclarationPaths } from '../../.github/scripts/esm-declarations.mjs';

const validator = resolve(import.meta.dirname, '../../.github/scripts/validate-packages.mjs');
let root: string;

beforeEach(() => {
  root = mkdtempSync(resolve(tmpdir(), 'autark-package-validation-'));
  for (const name of ['autk-core', 'autk-map', 'autk-db', 'autk-plot', 'autk-compute', 'autk-ui', 'autk']) {
    const dir = resolve(root, name);
    mkdirSync(resolve(dir, 'dist'), { recursive: true });
    writeFileSync(resolve(dir, 'package.json'), JSON.stringify({
      name: `@urban-toolkit/${name}`,
      version: '1.0.0',
      files: ['dist'],
      types: './dist/index.d.ts',
      exports: {
        '.': { types: './dist/index.d.ts', default: './dist/index.js' },
        ...(name === 'autk-ui' ? {
          './dom': { types: './dist/dom.d.ts', default: './dist/dom.js' },
          './tokens.css': './dist/tokens.css',
          './styles.css': './dist/styles.css',
        } : {}),
        './umd': `./dist/${name}.umd.cjs`,
      },
      dependencies: {
        ...(name !== 'autk' && name !== 'autk-ui' ? { '@types/geojson': '^7946.0.16' } : {}),
        ...(name !== 'autk-core' && name !== 'autk' && name !== 'autk-ui' ? { '@urban-toolkit/autk-core': '1.0.0' } : {}),
        ...(name === 'autk-db' ? { '@duckdb/duckdb-wasm': '1.33.1-dev57.0', 'apache-arrow': '^17.0.0' } : {}),
      },
    }));
    writeFileSync(resolve(dir, 'dist/index.js'), 'export {};\n');
    writeFileSync(resolve(dir, 'dist/index.d.ts'), 'export {};\n');
    writeFileSync(resolve(dir, 'dist', `${name}.js`), name === 'autk-ui' ? 'export {};' : "export * from '@urban-toolkit/autk-core';\n");
    writeFileSync(resolve(dir, 'dist', `${name}.umd.cjs`), name === 'autk-ui' ? 'module.exports = {};' : "module.exports = require('@urban-toolkit/autk-core');\n");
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
      writeFileSync(resolve(duckdb, 'package.json'), JSON.stringify({ main: './dist/duckdb-node.cjs', dependencies: { 'apache-arrow': '^17.0.0' } }));
      writeFileSync(resolve(duckdb, 'dist/duckdb-node.cjs'), '');
      for (const asset of ['duckdb-mvp.wasm', 'duckdb-browser-mvp.worker.js', 'duckdb-eh.wasm', 'duckdb-browser-eh.worker.js']) {
        writeFileSync(resolve(dir, 'dist', asset), '');
      }
    }
  }
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

describe('published package dependencies', () => {
  it('rejects a runtime Core dependency in standalone UI', () => {
    const file = resolve(root, 'autk-ui/package.json');
    const manifest = JSON.parse(readFileSync(file, 'utf8'));
    manifest.dependencies['@urban-toolkit/autk-core'] = '1.0.0';
    writeFileSync(file, JSON.stringify(manifest));
    const result = spawnSync(process.execPath, [validator], { cwd: root, encoding: 'utf8' });
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain('standalone UI package must remain dependency-free');
  }, 30_000);

  it.each([
    ['index.d.ts', "export type { AutkId } from '@urban-toolkit/autk-core';"],
    ['autk-ui.umd.cjs', "module.exports = require('@urban-toolkit/autk-core');"],
    ['index.js.map', JSON.stringify({ sources: ['../../autk-core/src/index.ts'] })],
  ])('rejects standalone UI artifacts that reference Core in %s', (file, content) => {
    writeFileSync(resolve(root, 'autk-ui/dist', file), content);
    const result = spawnSync(process.execPath, [validator], { cwd: root, encoding: 'utf8' });
    expect(result.status).not.toBe(0);
    expect(result.stderr).toMatch(/autk-ui: .* (references|bundles) an Autark/);
  }, 30_000);

  it('requires a browser-script export', () => {
    const file = resolve(root, 'autk-core/package.json');
    const manifest = JSON.parse(readFileSync(file, 'utf8'));
    delete manifest.exports['./umd'];
    writeFileSync(file, JSON.stringify(manifest));
    const result = spawnSync(process.execPath, [validator], { cwd: root, encoding: 'utf8' });
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain('missing browser-script entry');
  });

  it('requires direct public GeoJSON type dependencies', () => {
    const file = resolve(root, 'autk-core/package.json');
    const manifest = JSON.parse(readFileSync(file, 'utf8'));
    delete manifest.dependencies['@types/geojson'];
    writeFileSync(file, JSON.stringify(manifest));
    const result = spawnSync(process.execPath, [validator], { cwd: root, encoding: 'utf8' });
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain('direct @types/geojson dependency');
  });

  it.each(['autk-map.js', 'autk-map.umd.cjs'])('rejects %s without external core', file => {
    writeFileSync(resolve(root, 'autk-map/dist', file), 'export {};');
    const result = spawnSync(process.execPath, [validator], { cwd: root, encoding: 'utf8' });
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain(`${file} must reference external shared core`);
  }, 30_000);

  it.each([
    ['@duckdb/duckdb-wasm', '^1.33.1-dev57.0', 'exact reviewed version'],
    ['apache-arrow', '^21.2.0', 'direct Arrow major must match DuckDB'],
  ])('rejects incompatible %s metadata', (dependency, version, message) => {
    const file = resolve(root, 'autk-db/package.json');
    const manifest = JSON.parse(readFileSync(file, 'utf8'));
    manifest.dependencies[dependency] = version;
    writeFileSync(file, JSON.stringify(manifest));
    const result = spawnSync(process.execPath, [validator], { cwd: root, encoding: 'utf8' });
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain(message);
  }, 30_000);

  it('rejects dependencies between functional packages', () => {
    const file = resolve(root, 'autk-map/package.json');
    const manifest = JSON.parse(readFileSync(file, 'utf8'));
    manifest.dependencies['@urban-toolkit/autk-db'] = '1.0.0';
    writeFileSync(file, JSON.stringify(manifest));
    const result = spawnSync(process.execPath, [validator], { cwd: root, encoding: 'utf8' });
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain('functional packages must remain independent');
  }, 30_000);

  it.each(['0.9.0', 'workspace:*', 'file:../autk-core'])('rejects mismatched internal dependency %s', version => {
    const file = resolve(root, 'autk-map/package.json');
    const manifest = JSON.parse(readFileSync(file, 'utf8'));
    manifest.dependencies = { '@urban-toolkit/autk-core': version };
    writeFileSync(file, JSON.stringify(manifest));
    const result = spawnSync(process.execPath, [validator], { cwd: root, encoding: 'utf8' });
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain('must match workspace version 1.0.0');
  }, 30_000);

  it('rejects local references to non-workspace dependencies', () => {
    const file = resolve(root, 'autk-core/package.json');
    const manifest = JSON.parse(readFileSync(file, 'utf8'));
    manifest.dependencies = { other: 'file:../other' };
    writeFileSync(file, JSON.stringify(manifest));
    const result = spawnSync(process.execPath, [validator], { cwd: root, encoding: 'utf8' });
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain('unpublished local reference');
  });
});

describe('published package declarations', () => {
  it('allows package imports and relative imports within the published package', () => {
    writeFileSync(resolve(root, 'autk-map/dist/local.d.ts'), 'export type Value = number;\n');
    writeFileSync(resolve(root, 'autk-map/dist/index.d.ts'), `
      import type { BoundingBox } from '@urban-toolkit/autk-core';
      export type { Value } from './local';
      export type Box = BoundingBox;
    `);
    // An unpublished source file must not affect artifact validation.
    mkdirSync(resolve(root, 'autk-map/src'));
    writeFileSync(resolve(root, 'autk-map/src/local.d.ts'), "export * from '../../autk-core/src/index.ts';\n");
    const result = spawnSync(process.execPath, [validator], { cwd: root, encoding: 'utf8' });
    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).toContain('Package validation passed.');
  }, 30_000);

  it.each(['d.ts', 'd.cts', 'd.mts'])('rejects sibling source references in packed .%s files', (extension) => {
    writeFileSync(resolve(root, `autk-map/dist/leak.${extension}`), "export type { BoundingBox } from '../../autk-core/src/index.ts';\n");
    const result = spawnSync(process.execPath, [validator], { cwd: root, encoding: 'utf8' });
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain(`autk-map: dist/leak.${extension} imports ../../autk-core/src/index.ts`);
    expect(result.stderr).toContain('outside the published package');
  }, 30_000);

  it('rejects paths into a sibling whose name starts with the package name', () => {
    writeFileSync(resolve(root, 'autk-map/dist/index.d.ts'), "export * from '../../autk-map-extra/index.d.ts';\n");
    const result = spawnSync(process.execPath, [validator], { cwd: root, encoding: 'utf8' });
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain('outside the published package');
  }, 30_000);

  it('rejects inline import() type references escaping the package', () => {
    writeFileSync(resolve(root, 'autk-map/dist/index.d.ts'), "export type Leak = import('../../autk-core/src/index').BoundingBox;\n");
    const result = spawnSync(process.execPath, [validator], { cwd: root, encoding: 'utf8' });
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain('outside the published package');
  }, 30_000);

  it('rejects triple-slash reference paths escaping the package', () => {
    writeFileSync(resolve(root, 'autk-map/dist/index.d.ts'), '/// <reference path="../../autk-core/src/index.d.ts" />\nexport {};\n');
    const result = spawnSync(process.execPath, [validator], { cwd: root, encoding: 'utf8' });
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain('outside the published package');
  }, 30_000);

  it.each([
    ['autk-db/dist/autk-db.umd.cjs', "module.exports = require('@urban-toolkit/autk-core'); require('node:path');\n"],
    ['autk-db/dist/chunk-browser.js', "import 'node:worker_threads';\n"],
    ['autk-map/dist/autk-map.umd.cjs', "module.exports = require('@urban-toolkit/autk-core'); require('node:fs');\n"],
  ])('rejects Node built-in leaks in browser artifact %s', (relativeFile, content) => {
    writeFileSync(resolve(root, relativeFile), content);
    const result = spawnSync(process.execPath, [validator], { cwd: root, encoding: 'utf8' });
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain('leaks node:');
  }, 30_000);

  it('keeps the CommonJS API when a repeated build finds an ESM re-export on disk', () => {
    const script = new URL('../../.github/scripts/package-declarations.mjs', import.meta.url).href;
    const result = spawnSync(process.execPath, ['--input-type=module', '-e', `
      import { writePackageDeclarations } from ${JSON.stringify(script)};
      import { resolve } from 'node:path';
      const files = new Map([[resolve('dist/index.d.ts'), 'export declare class AutkComputeEngine {}']]);
      writePackageDeclarations(files);
      writePackageDeclarations(files);
    `], { cwd: resolve(root, 'autk-compute'), encoding: 'utf8' });
    expect(result.status, result.stderr).toBe(0);
    expect(readFileSync(resolve(root, 'autk-compute/dist/index.d.cts'), 'utf8')).toContain('class AutkComputeEngine');
  });

  it('rewrites dotted relative declaration specifiers in writeEsmDeclarationPaths', () => {
    const dtsDir = resolve(root, 'esm-dts');
    mkdirSync(dtsDir, { recursive: true });
    const indexPath = resolve(dtsDir, 'index.d.ts');
    const dottedPath = resolve(dtsDir, 'foo.types.d.ts');
    const indexText = "export type { Foo } from './foo.types';\nexport * from './already.js';\n";
    const dottedText = 'export type Foo = string;\n';
    writeFileSync(indexPath, indexText);
    writeFileSync(dottedPath, dottedText);

    writeEsmDeclarationPaths(new Map([
      [indexPath, indexText],
      [dottedPath, dottedText],
    ]));

    expect(readFileSync(indexPath, 'utf8')).toBe("export type { Foo } from './foo.types.js';\nexport * from './already.js';\n");
  });
});
