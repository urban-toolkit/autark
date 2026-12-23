import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { relative, resolve, sep } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { writeEsmDeclarationPaths } from '../../../../.github/scripts/esm-declarations.mjs';
import { validatePackages } from '../../../../.github/scripts/package-checks.mjs';
import { packageWorkspace } from '../../../fixtures/package-workspace';

let root: string;
beforeEach(() => {
  root = packageWorkspace();
});

// Use fixture contents here. The CLI suite tests npm's file selection.
function validate() {
  validatePackages(root, (dir: string) =>
    readdirSync(resolve(dir, 'dist'), { recursive: true, withFileTypes: true })
      .filter((file) => file.isFile())
      .map((file) => relative(dir, resolve(file.parentPath, file.name)).split(sep).join('/')),
  );
}

describe('published package dependencies', () => {
  it('rejects a runtime Core dependency in standalone UI', () => {
    const file = resolve(root, 'autk-ui/package.json');
    const manifest = JSON.parse(readFileSync(file, 'utf8'));
    manifest.dependencies['@urban-toolkit/autk-core'] = '1.0.0';
    writeFileSync(file, JSON.stringify(manifest));
    expect(validate).toThrow('standalone UI package must remain dependency-free');
  });

  it.each([
    ['index.d.ts', "export type { AutkId } from '@urban-toolkit/autk-core';"],
    ['autk-ui.umd.cjs', "module.exports = require('@urban-toolkit/autk-core');"],
    ['index.js.map', JSON.stringify({ sources: ['../../autk-core/src/index.ts'] })],
  ])('rejects standalone UI artifacts that reference Core in %s', (file, content) => {
    writeFileSync(resolve(root, 'autk-ui/dist', file), content);
    expect(validate).toThrow(/autk-ui: .* (references|bundles) an Autark/);
  });

  it('requires a browser-script export', () => {
    const file = resolve(root, 'autk-core/package.json');
    const manifest = JSON.parse(readFileSync(file, 'utf8'));
    delete manifest.exports['./umd'];
    writeFileSync(file, JSON.stringify(manifest));
    expect(validate).toThrow('missing browser-script entry');
  });

  it('requires direct public GeoJSON type dependencies', () => {
    const file = resolve(root, 'autk-core/package.json');
    const manifest = JSON.parse(readFileSync(file, 'utf8'));
    delete manifest.dependencies['@types/geojson'];
    writeFileSync(file, JSON.stringify(manifest));
    expect(validate).toThrow('direct @types/geojson dependency');
  });

  it.each(['autk-map.js', 'autk-map.umd.cjs'])('rejects %s without external core', (file) => {
    writeFileSync(resolve(root, 'autk-map/dist', file), 'export {};');
    expect(validate).toThrow(`${file} must reference external shared core`);
  });

  it.each([
    ['@duckdb/duckdb-wasm', '^1.33.1-dev57.0', 'exact reviewed version'],
    ['apache-arrow', '^21.2.0', 'direct Arrow major must match DuckDB'],
  ])('rejects incompatible %s metadata', (dependency, version, message) => {
    const file = resolve(root, 'autk-db/package.json');
    const manifest = JSON.parse(readFileSync(file, 'utf8'));
    manifest.dependencies[dependency] = version;
    writeFileSync(file, JSON.stringify(manifest));
    expect(validate).toThrow(message);
  });

  it('rejects dependencies between functional packages', () => {
    const file = resolve(root, 'autk-map/package.json');
    const manifest = JSON.parse(readFileSync(file, 'utf8'));
    manifest.dependencies['@urban-toolkit/autk-db'] = '1.0.0';
    writeFileSync(file, JSON.stringify(manifest));
    expect(validate).toThrow('functional packages must remain independent');
  });

  it.each(['0.9.0', 'workspace:*', 'file:../autk-core'])('rejects mismatched internal dependency %s', (version) => {
    const file = resolve(root, 'autk-map/package.json');
    const manifest = JSON.parse(readFileSync(file, 'utf8'));
    manifest.dependencies = { '@urban-toolkit/autk-core': version };
    writeFileSync(file, JSON.stringify(manifest));
    expect(validate).toThrow('must match workspace version 1.0.0');
  });

  it('rejects local references to non-workspace dependencies', () => {
    const file = resolve(root, 'autk-core/package.json');
    const manifest = JSON.parse(readFileSync(file, 'utf8'));
    manifest.dependencies = { other: 'file:../other' };
    writeFileSync(file, JSON.stringify(manifest));
    expect(validate).toThrow('unpublished local reference');
  });
});

describe('published package declarations', () => {
  it('rejects test declarations emitted into a nested output folder', () => {
    const folder = resolve(root, 'autk-core/dist/autk-core/test/vitest');
    mkdirSync(folder, { recursive: true });
    writeFileSync(resolve(folder, 'unit.test.d.ts'), 'export {};');
    expect(validate).toThrow('unexpected test artifact in npm package');
  });

  it.each(['d.ts', 'd.cts', 'd.mts'])('rejects sibling source references in packed .%s files', (extension) => {
    writeFileSync(
      resolve(root, `autk-map/dist/leak.${extension}`),
      "export type { BoundingBox } from '../../autk-core/src/index.ts';\n",
    );
    expect(validate).toThrow(
      `autk-map: dist/leak.${extension} imports ../../autk-core/src/index.ts, which is outside the published package`,
    );
  });

  it('rejects paths into a sibling whose name starts with the package name', () => {
    writeFileSync(resolve(root, 'autk-map/dist/index.d.ts'), "export * from '../../autk-map-extra/index.d.ts';\n");
    expect(validate).toThrow('outside the published package');
  });

  it('rejects inline import() type references escaping the package', () => {
    writeFileSync(
      resolve(root, 'autk-map/dist/index.d.ts'),
      "export type Leak = import('../../autk-core/src/index').BoundingBox;\n",
    );
    expect(validate).toThrow('outside the published package');
  });

  it('rejects triple-slash reference paths escaping the package', () => {
    writeFileSync(
      resolve(root, 'autk-map/dist/index.d.ts'),
      '/// <reference path="../../autk-core/src/index.d.ts" />\nexport {};\n',
    );
    expect(validate).toThrow('outside the published package');
  });

  it.each([
    ['autk-db/dist/autk-db.umd.cjs', "module.exports = require('@urban-toolkit/autk-core'); require('node:path');\n"],
    ['autk-db/dist/chunk-browser.js', "import 'node:worker_threads';\n"],
    ['autk-map/dist/autk-map.umd.cjs', "module.exports = require('@urban-toolkit/autk-core'); require('node:fs');\n"],
  ])('rejects Node built-in leaks in browser artifact %s', (relativeFile, content) => {
    writeFileSync(resolve(root, relativeFile), content);
    expect(validate).toThrow('leaks node:');
  });

  it('keeps the CommonJS API when a repeated build finds an ESM re-export on disk', () => {
    const script = new URL('../../../../.github/scripts/package-declarations.mjs', import.meta.url).href;
    const result = spawnSync(
      process.execPath,
      [
        '--input-type=module',
        '-e',
        `
      import { writePackageDeclarations } from ${JSON.stringify(script)};
      import { resolve } from 'node:path';
      const files = new Map([[resolve('dist/index.d.ts'), 'export declare class AutkComputeEngine {}']]);
      writePackageDeclarations(files);
      writePackageDeclarations(files);
    `,
      ],
      { cwd: resolve(root, 'autk-compute'), encoding: 'utf8' },
    );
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

    writeEsmDeclarationPaths(
      new Map([
        [indexPath, indexText],
        [dottedPath, dottedText],
      ]),
    );

    expect(readFileSync(indexPath, 'utf8')).toBe(
      "export type { Foo } from './foo.types.js';\nexport * from './already.js';\n",
    );
  });
});
