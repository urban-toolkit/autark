import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { it } from 'vitest';

it('shares runtime exports across root namespaces, subpaths and standalone packages in ESM and CommonJS', () => {
  const fixture = resolve(import.meta.dirname, '../../../fixtures/exports.mjs');
  execFileSync(process.execPath, [fixture], { stdio: 'pipe' });
});
