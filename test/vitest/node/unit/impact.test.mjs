import { execFileSync } from 'node:child_process';
import { mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished } from 'vitest';
import { select } from '../../../catalog.mjs';
import { changes, planChanges } from '../../../impact.mjs';

const plan = (...paths) => planChanges({ paths });
const files = result => result.tests.map(t => t.file);

it('includes both sides of renames, staged, unstaged and new paths without splitting spaces', () => {
    const cwd = mkdtempSync(join(tmpdir(), 'autark-diff-'));
    onTestFinished(() => rmSync(cwd, { recursive: true, force: true }));
    const git = (...args) => execFileSync('git', args, { cwd, stdio: 'pipe' });
    const write = name => writeFileSync(join(cwd, name), 'data');
    git('init', '-q');
    write('old name');
    write('edited');
    git('add', '.');
    git('-c', 'user.name=Test', '-c', 'user.email=test@example.org', '-c', 'commit.gpgSign=false', 'commit', '-qm', 'base');
    git('branch', 'baseline');
    renameSync(join(cwd, 'old name'), join(cwd, 'renamed'));
    git('add', '-A');
    write('untracked');
    writeFileSync(join(cwd, 'edited'), 'changes');
    expect(changes({ cwd, staged: true }).paths).toEqual(['old name', 'renamed']);
    expect(changes({ cwd, base: 'baseline' }).paths).toEqual(['edited', 'old name', 'renamed', 'untracked']);
    const missing = planChanges(changes({ cwd, base: 'missing' }));
    expect(missing.tests).toEqual(select('full'));
    expect(missing.checkPackages).toBe(true);
});

it.each(['autk-core/src/crs.ts', 'package-lock.json', 'test/catalog.mjs', '.github/workflows/ci.yml',
    'autk-map/test/fixtures/map-scene.ts', 'unknown/input', 'autk-db/test/vitest/node/unit/deleted.test.ts'])(
    'uses complete verification for %s', path => {
        const result = plan(path);
        expect(result.tests).toEqual(select('full'));
        expect(result.checkPackages).toBe(true);
    });

it('keeps Plot DOM and road picking together without unrelated Node city imports', () => {
    const result = plan('autk-plot/src/plot.ts');
    const paths = files(result);
    for (const test of select('browser').filter(t => t.file.startsWith('autk-plot/'))) expect(paths).toContain(test.file);
    for (const file of ['plot-ui.browser.ts', 'map-plot.webgpu.ts', 'db-compute-views.webgpu.ts', 'urban-pulse-tabs.browser.ts'])
        expect(paths.some(path => path.endsWith('/' + file))).toBe(true);
    expect(paths.some(path => path.endsWith('/niteroi-identity.webgpu.ts'))).toBe(true);
    expect(result.tests.some(t => (t.group === 'large' && t.environment === 'vitest/node') || t.file.startsWith('autk-db/'))).toBe(false);
});

it('includes real rendering and affected apps for shaders and UI styles', () => {
    const map = files(plan('autk-map/src/shaders/terrain.vert.wgsl'));
    expect(map.some(f => f.endsWith('/terrain-shader.webgpu.ts'))).toBe(true);
    const ui = files(plan('autk-ui/src/styles/tokens.css'));
    for (const file of ['visual.spec.ts', 'map-controls.webgpu.ts', 'urbane-csv.browser.ts', 'workspace.spec.ts'])
        expect(ui.some(f => f.endsWith('/' + file))).toBe(true);
    const compute = files(plan('autk-compute/src/engine.ts'));
    for (const file of ['reference.webgpu.ts', 'classifier.webgpu.ts', 'shadow-profiler-area.webgpu.ts', 'compute.spec.ts'])
        expect(compute.some(f => f.endsWith('/' + file))).toBe(true);
});

it('selects city data independently and includes tests that exercise two applications', () => {
    const chicago = files(plan('usecases/public/data/shadows-chicago.osm.pbf'));
    expect(chicago.some(f => f.endsWith('/chicago-pbf.test.ts'))).toBe(true);
    expect(chicago.some(f => f.includes('niteroi-pbf'))).toBe(false);
    const urbane = files(plan('usecases/src/urbane/src/app.ts'));
    expect(urbane.some(f => f.endsWith('/urbane-shadows-controls.browser.ts'))).toBe(true);
    expect(urbane.some(f => f.includes('urban-pulse') || f.includes('urbane-pbf'))).toBe(false);
});

it('distinguishes consumed documentation and ordinary reports', () => {
    expect(plan('.doc/next/08-BENCHMARKS.md', 'test/EXECUTION.md').tests).toEqual([]);
    expect(files(plan('autk/README.md')).some(f => f.endsWith('/readme.test.ts'))).toBe(true);
    expect(files(plan('autk-ui/README.md')).some(f => f.endsWith('/component-contracts.test.ts'))).toBe(true);
});

it('treats root memory as documentation without hiding other changes or reducing required profiles', () => {
    const paths = ['MEMORY.md'];
    expect(plan(...paths)).toMatchObject({ docs: paths, tests: [], build: [], checkPackages: false });
    const file = 'autk-map/test/vitest/node/unit/terrain-seams.test.ts';
    expect(files(plan('MEMORY.md', file))).toEqual([file]);
    expect(planChanges({ paths }, { broad: true }).tests).toEqual(planChanges({ paths: [] }, { broad: true }).tests);
    expect(planChanges({ paths }, { full: true }).tests).toEqual(select('full'));
});

it('runs a changed test alone and deduplicates overlapping reasons', () => {
    const file = 'autk-map/test/vitest/node/unit/terrain-seams.test.ts';
    expect(files(plan(file))).toEqual([file]);
    expect(plan(file).build).toEqual(['autk-core', 'autk-map']);
    const paths = files(plan(file, 'autk-map/src/map.ts', 'autk-ui/src/dom.ts'));
    expect(paths).toContain(file);
    expect(new Set(paths).size).toBe(paths.length);
});

it('retains the main baseline and can force all checks even for an empty diff', () => {
    const main = planChanges({ paths: [] }, { broad: true });
    expect(main.checkPackages).toBe(true);
    for (const t of select('full', 'vitest/node')) expect(files(main)).toContain(t.file);
    expect(planChanges({ paths: [] }, { full: true }).tests).toEqual(select('full'));
});
