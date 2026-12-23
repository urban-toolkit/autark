import { execFileSync } from 'node:child_process';
import { globSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

describe('built UI package', () => {
  it('keeps declaration files for tests out of the published directory', () => {
    const cwd = resolve(import.meta.dirname, '../../../../dist');
    const declarations = globSync('**/*.d.{ts,cts}', { cwd });
    expect(declarations).toContain('dom.d.ts');
    expect(declarations.filter((path) => path.split(/[\\/]/).includes('test'))).toEqual([]);
  });

  it('runs the standalone search panel with the published root entry and no browser', () => {
    const fixture = resolve(import.meta.dirname, '../../../fixtures/search-panel.node.mjs');
    execFileSync(process.execPath, [fixture], { stdio: 'pipe' });
  });

  it('type-checks the built root entry in a Node consumer without DOM lib', () => {
    const dir = mkdtempSync(resolve(tmpdir(), 'autk-ui-node-types-'));
    try {
      const distIndex = resolve(import.meta.dirname, '../../../../dist/index.js');
      writeFileSync(
        resolve(dir, 'consumer.ts'),
        `import { bindUrl, choice, choices, flag, Latest, linked, Opening, type UrlBrowser } from ${JSON.stringify(distIndex)};
const state = choices({ mode: choice(['a', 'b'], 'a'), on: flag() });
const link = linked<number[]>({ initial: [] });
const latest = new Latest();
const opening = new Opening<number>(() => {});
const checkBind = (browser: UrlBrowser) => bindUrl(state, { part: 'hash' }, browser);
export { state, link, latest, opening, checkBind };
`,
      );
      writeFileSync(
        resolve(dir, 'tsconfig.json'),
        JSON.stringify({
          compilerOptions: {
            target: 'ES2022',
            module: 'NodeNext',
            moduleResolution: 'NodeNext',
            lib: ['ES2022'],
            typeRoots: [resolve(import.meta.dirname, '../../../../../node_modules/@types')],
            types: ['node'],
            strict: true,
            noEmit: true,
            skipLibCheck: false,
          },
          include: ['consumer.ts'],
        }),
      );
      const tsc = resolve(import.meta.dirname, '../../../../../node_modules/typescript/bin/tsc');
      execFileSync(process.execPath, [tsc, '-p', resolve(dir, 'tsconfig.json')], { stdio: 'pipe' });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
