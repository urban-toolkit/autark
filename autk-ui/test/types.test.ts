import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  choice,
  choices,
  custom,
  flag,
  integer,
  list,
  numbers,
  omitDefault,
} from '../src/index';
import { segmented, toggles } from '../src/dom';

describe('type safety and Node-only root boundary', () => {
  it('enforces field types and control constraints at compile time', () => {
    const settings = choices({
      level: choice(['town', 'state'], 'town'),
      layers: list(choice(['depth', 'risk'], 'depth')),
      frame: integer({ min: 0, fallback: null }),
      point: numbers(2),
      split: flag(),
      scenario: custom(
        (raw) => ({ name: raw ?? 'coastal' }),
        (value) => value.name,
      ),
    });

    settings.update({ level: 'town', frame: 1, point: [0, 1], layers: ['risk'], split: true });
    settings.set('frame', null);
    settings.set('scenario', { name: 'pluvial' });

    const checkControls = () => {
      segmented(settings, 'level', { label: 'Level', text: (value) => ({ town: 'Town', state: 'State' })[value] });
      toggles(settings, 'layers', { label: 'Layers', text: (value) => ({ depth: 'Depth', risk: 'Risk' })[value] });
      // @ts-expect-error unknown level
      settings.set('level', 'other');
      // @ts-expect-error frame is numeric
      settings.update({ frame: '1' });
      // @ts-expect-error toggles needs a list
      toggles(settings, 'level', { label: 'Level', text: String });
      // @ts-expect-error segmented needs a single choice
      segmented(settings, 'layers', { label: 'Layers', text: String });
      // @ts-expect-error numbers cannot be used as choice controls
      segmented(settings, 'point', { label: 'Point', text: String });
    };

    const quiet = choices({
      mode: omitDefault(choice(['2d', '3d'], '3d')),
      layers: omitDefault(list(choice(['a', 'b'], 'a'))),
    });
    const checkOmitDefault = () => {
      segmented(quiet, 'mode', { label: 'Mode', text: String });
      toggles(quiet, 'layers', { label: 'Layers', text: String });
      // @ts-expect-error still a choice of two
      quiet.set('mode', '4d');
    };

    expect(typeof checkControls).toBe('function');
    expect(typeof checkOmitDefault).toBe('function');
  });

  it('runs the standalone search panel with the published root entry and no browser', () => {
    const example = resolve(import.meta.dirname, '../../examples/analytical-workflows/04-late-read.mjs');
    execFileSync(process.execPath, [example], { stdio: 'pipe' });
  });

  it('type-checks the built root entry in a Node consumer without DOM lib', () => {
    const dir = mkdtempSync(resolve(tmpdir(), 'autk-ui-node-types-'));
    try {
      const distIndex = resolve(import.meta.dirname, '../dist/index.js');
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
            typeRoots: [resolve(import.meta.dirname, '../../node_modules/@types')],
            types: ['node'],
            strict: true,
            noEmit: true,
            skipLibCheck: true,
          },
          include: ['consumer.ts'],
        }),
      );
      const tsc = resolve(import.meta.dirname, '../../node_modules/typescript/bin/tsc');
      execFileSync(process.execPath, [tsc, '-p', resolve(dir, 'tsconfig.json')], { stdio: 'pipe' });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
