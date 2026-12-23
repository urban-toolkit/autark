import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, it } from 'vitest';
import { packageWorkspace } from '../../../fixtures/package-workspace';

const validator = resolve(import.meta.dirname, '../../../../.github/scripts/validate-packages.mjs');
function run(root: string) {
  return spawnSync(process.execPath, [validator], {
    cwd: root,
    encoding: 'utf8',
    env: { ...process.env, npm_config_cache: resolve(root, '.npm') },
  });
}

it('allows package imports and relative imports within the published package', () => {
  const root = packageWorkspace();
  writeFileSync(resolve(root, 'autk-map/dist/local.d.ts'), 'export type Value = number;\n');
  writeFileSync(
    resolve(root, 'autk-map/dist/index.d.ts'),
    `
      import type { BoundingBox } from '@urban-toolkit/autk-core';
      export type { Value } from './local';
      export type Box = BoundingBox;
    `,
  );
  // An unpublished source file must not affect artifact validation.
  mkdirSync(resolve(root, 'autk-map/src'));
  writeFileSync(resolve(root, 'autk-map/src/local.d.ts'), "export * from '../../autk-core/src/index.ts';\n");
  const result = run(root);
  expect(result.status, result.stderr).toBe(0);
  expect(result.stdout).toContain('Package validation passed.');
}, 30_000);

it('rejects a declared entry that exists locally but npm excludes', () => {
  const root = packageWorkspace();
  writeFileSync(resolve(root, 'autk-core/dist/.npmignore'), 'index.d.ts\n');
  const result = run(root);
  expect(result.status).not.toBe(0);
  expect(result.stderr).toContain('npm pack is missing dist/index.d.ts');
}, 30_000);
