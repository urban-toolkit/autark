import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished } from 'vitest';
import { classify, select } from '../../../catalog.mjs';
import { planChanges } from '../../../impact.mjs';
import { checkpoint } from '../../../local-cache.mjs';
import { localPlan } from '../../../local-plan.mjs';

function temporary() {
    const dir = mkdtempSync(join(tmpdir(), 'autark-local-'));
    onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
    return dir;
}

const names = plan => plan.tests.map(t => t.file.split('/').at(-1));

it('keeps reports out of both local modes and the local shortcut out of integration', () => {
    const paths = ['.doc/next/notes.md', '.doc/archive/results.csv', '.doc/GALLERY-REVIEW.md', '.doc/COMPUTE-EXAMPLES.md',
        'AGENTS.md', 'MEMORY.md', 'README.md', 'test/EXECUTION.md'];
    for (const mode of ['dev', 'task']) {
        expect(localPlan(mode, paths)).toMatchObject({ tests: [], types: [], build: [] });
    }
    expect(planChanges({ paths }).tests).toEqual(select('full'));
    expect(names(localPlan('task', ['.doc/NPM-RELEASE.md']))).toContain('release.test.ts');
    expect(names(localPlan('dev', ['autk/README.md']))).toContain('readme.test.ts');
    expect(localPlan('dev', ['unclassified/new']).notes.join()).toContain('Unknown owner');
});

it('selects directly imported units and real rendering or WebGPU checks', () => {
    const raycast = localPlan('dev', ['autk-compute/src/pipelines/raycast/raycast.ts']);
    expect(names(raycast).sort()).toEqual(['raycast.test.ts', 'raycast.webgpu.ts']);
    expect(raycast.build).toEqual(['autk-core', 'autk-compute']);
    const picking = names(localPlan('dev', ['autk-map/src/map-picking.ts']));
    expect(picking).toContain('picking-overlap.webgpu.ts');
    expect(picking).toContain('picking-skipped.test.ts');
    const shader = names(localPlan('dev', ['autk-map/src/shaders/terrain.vert.wgsl']));
    expect(shader).toContain('terrain-seams.test.ts');
    expect(shader).toContain('terrain-shader.webgpu.ts');
});

it('widens task coverage to owner, direct public consumers and types without running every app', () => {
    const paths = ['autk-core/src/feature-identity.ts'];
    expect(localPlan('dev', paths).build).toEqual([]);
    const plan = localPlan('task', paths);
    expect(plan.types).toEqual(['autk-core']);
    expect(names(plan)).toContain('feature-identity-types.test.ts');
    expect(names(plan)).toContain('feature-identity.test.ts');
    expect(plan.tests.length).toBeGreaterThan(localPlan('dev', paths).tests.length);
    expect(plan.tests.length).toBeLessThan(planChanges({ paths }).tests.length);
    expect(names(plan)).not.toContain('chicago-pbf.test.ts');
});

it('limits a compute example to its Playwright case and preserves edited tests', () => {
    const example = 'gallery/src/autk-compute/raycast.ts';
    const plan = localPlan('dev', [example]);
    expect(names(plan)).toEqual(['compute.spec.ts']);
    expect(plan.grep).toBe('\\bA10\\b');
    const edited = 'autk-map/test/vitest/node/unit/terrain-seams.test.ts';
    expect(names(localPlan('dev', [edited]))).toEqual(['terrain-seams.test.ts']);
    const mixed = localPlan('dev', [example, edited]);
    expect(mixed.grep).toBeUndefined();
    expect(names(mixed)).toContain('terrain-seams.test.ts');
    expect(localPlan('task', [example]).grep).toBeUndefined();
    expect(localPlan('dev', ['gallery/src/example.ts']).tests.every(t => t.file.startsWith('gallery/'))).toBe(true);
});

it('connects a UI addition to the original page and keeps other lessons out of its title filter', () => {
    const fixture = {
        'gallery/catalog.ts': "{ id: 'D01', path: 'src/autk-map/page.html' }\nwithUi('U13', 'D01', 'Load')",
        'gallery/test/playwright/e2e/additions.spec.ts': "test('U13 retries loading', run); test('U02 brushes', run);",
        'gallery/test/playwright/e2e/other.spec.ts': "test('U07 toggles', run);",
        'gallery/test/vitest/node/integration/ui-examples.test.ts': 'checkContracts();',
    };
    const suite = Object.keys(fixture).slice(1).map(classify);
    const plan = path => localPlan('dev', [path], suite, file => fixture[file]);
    const ui = plan('gallery/src/autk-ui/additions/U13.ts');
    expect(names(ui)).toEqual(['additions.spec.ts', 'ui-examples.test.ts']);
    expect(ui.grep).toBe('\\bU13\\b');
    expect(names(plan('gallery/src/autk-map/page.ts'))).toEqual(['additions.spec.ts']);
});

it('keeps task and iteration work independent and detects edits, deletions and reversions', () => {
    const dir = temporary();
    const a = { base: 'main', context: 'one', inputs: { file: 'first', removed: null } };
    const b = { ...a, inputs: { file: 'second', removed: null } };
    const dev = join(dir, 'dev.json');
    const task = join(dir, 'task.json');
    expect(checkpoint(dev, a).paths).toEqual(['file', 'removed']);
    checkpoint(dev, a).pass(a);
    expect(checkpoint(dev, a).paths).toEqual([]);
    expect(checkpoint(dev, b).paths).toEqual(['file']);
    expect(checkpoint(task, b).paths).toEqual(['file', 'removed']);
    expect(checkpoint(dev, { ...a, inputs: {} }).paths).toEqual(['file', 'removed']);
    expect(checkpoint(dev, { ...a, context: 'two' }).paths).toEqual(['file', 'removed']);
    expect(checkpoint(dev, { ...a, base: 'new' }).paths).toEqual(['file', 'removed']);
});

it('retries interrupted work even after a forced run and rejects changes during execution', () => {
    const path = join(temporary(), 'receipt.json');
    const a = { base: 'main', context: 'one', inputs: { file: 'a' } };
    checkpoint(path, a).pass(a);
    const retry = checkpoint(path, a, true);
    retry.begin();
    expect(checkpoint(path, a).paths).toEqual(['file']);
    expect(() => retry.pass({ ...a, inputs: { file: 'b' } })).toThrow(/changed/);
    expect(checkpoint(path, a).paths).toEqual(['file']);
    retry.pass(a);
    expect(checkpoint(path, a).paths).toEqual([]);
});

it('reuses builds only with matching dependencies, inputs and output content', () => {
    const cwd = temporary();
    for (const name of ['autk-core', 'autk-map']) {
        mkdirSync(join(cwd, name, 'src'), { recursive: true });
        writeFileSync(join(cwd, name, 'src/index.ts'), 'first');
    }
    const module = new URL('../../../local-cache.mjs', import.meta.url).href;
    const script = [
        'import { localBuilds } from ' + JSON.stringify(module),
        "import { mkdirSync, appendFileSync, writeFileSync } from 'node:fs'",
        "localBuilds(['autk-core', 'autk-map'], false, lib => {",
        "  mkdirSync(lib + '/dist', { recursive: true })",
        "  writeFileSync(lib + '/dist/index.js', 'ok')",
        "  appendFileSync('log', lib + ' ')",
        '})()',
    ].join('\n');
    const run = () => execFileSync(process.execPath, ['--input-type=module', '-e', script], { cwd });
    const log = () => readFileSync(join(cwd, 'log'), 'utf8').trim().split(' ');
    run();
    run();
    expect(log()).toEqual(['autk-core', 'autk-map']);
    writeFileSync(join(cwd, 'autk-map/dist/index.js'), 'stale');
    run();
    expect(log().slice(2)).toEqual(['autk-map']);
    writeFileSync(join(cwd, 'autk-core/src/index.ts'), 'other');
    run();
    expect(log().slice(3)).toEqual(['autk-core', 'autk-map']);
});
