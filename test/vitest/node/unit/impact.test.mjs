import { execFileSync } from 'node:child_process';
import { mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished } from 'vitest';
import { select } from '../../../catalog.mjs';
import { changes, planChanges, planSuite } from '../../../impact.mjs';
import { applicationTests, apps, integrations, libraries } from '../../../owners.mjs';

const plan = (...paths) => planChanges({ paths });
const suite = select('full');
const coreSuite = () => suite.filter(t => !/^(usecases|tutorial)\//.test(t.file));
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
    expect(missing.tests).toEqual(coreSuite());
    expect(missing.checkPackages).toBe(true);
});

it('can run each workspace, use case or integration suite directly', () => {
    for (const owner of [...libraries, 'tutorial', 'gallery']) {
        expect(planSuite(owner).tests).toEqual(suite.filter(t => t.file.startsWith(owner + '/')));
    }
    for (const app of apps) expect(files(planSuite(app))).toEqual(appFiles(app));
    expect(files(planSuite('integrations')).sort()).toEqual([...integrations.keys()].sort());
    expect(() => planSuite('unrecognized')).toThrow();
});

it.each(libraries)('runs %s, its boundaries and the Gallery', owner => {
    const result = plan(owner + '/src/changed.ts');
    const expected = suite.filter(({ file }) => file.startsWith(owner + '/') || file.startsWith('gallery/') ||
        integrations.get(file)?.includes(owner));
    expect(result.tests).toEqual(expected);
    expect(result.tests.some(t => t.file.startsWith(owner + '/'))).toBe(true);
    expect(result.types).toContain(owner);
    expect(result.browsers).toBe(true);
    expect(result.build).toEqual(libraries);
});

it('includes both sides of each registered boundary and excludes independent pairs', () => {
    for (const [file, owners] of integrations) {
        expect(suite.some(t => t.file === file), file).toBe(true);
        expect(owners.length).toBeGreaterThan(1);
    }
    const plot = files(plan('autk-plot/src/plot.ts')).map(path => path.split('/').at(-1));
    expect(plot).toEqual(expect.arrayContaining(['map-plot.webgpu.ts', 'plot-ui.browser.ts', 'db-compute-views.webgpu.ts']));
    expect(plot).not.toContain('map-controls.webgpu.ts');
    expect(plot).not.toContain('render-layer-parity.test.ts');
    const ui = files(plan('autk-ui/src/styles/tokens.css')).map(path => path.split('/').at(-1));
    expect(ui).toEqual(expect.arrayContaining(['visual.spec.ts', 'map-controls.webgpu.ts', 'map-ui.browser.ts']));
    expect(ui).not.toContain('db-compute-views.webgpu.ts');
});

it.each(['gallery', 'tutorial'])('isolates %s and starts its own page tests', owner => {
    const result = plan(owner + '/index.html');
    expect(result.tests).toEqual(suite.filter(t => t.file.startsWith(owner + '/')));
    expect(result.browsers).toBe(true);
    expect(result.checkPackages).toBe(false);
});

const appFiles = app => files(plan('usecases/src/' + app + '/app.ts'));
it.each(apps)('keeps %s independent, including browser and large checks', app => {
    const tests = appFiles(app);
    expect(tests.some(file => file.includes('/browser/'))).toBe(true);
    expect(tests.some(file => file.includes('/node/'))).toBe(true);
    expect(tests.every(file => file.startsWith('usecases/') && applicationTests(file).includes(app))).toBe(true);
});

it('keeps separate app assertions in their own suites and covers the complete app inventory', () => {
    const combined = new Set(apps.flatMap(appFiles));
    const unassigned = suite.filter(t => t.file.startsWith('usecases/') && !combined.has(t.file));
    expect(unassigned.map(t => t.file.split('/').at(-1))).toEqual(['bundle.test.ts', 'public-assets.test.ts']);
    const urbane = appFiles('urbane').join(' ');
    expect(urbane).toContain('urbane-pbf.test.ts');
    expect(urbane).toContain('urbane-shadows-controls.browser.ts');
    expect(urbane).toContain('urbane/logic.test.ts');
    expect(urbane).not.toMatch(/niteroi|chicago-pbf|taxivis|chronicles|shadow-profiler/);
    expect(appFiles('chronicles').join(' ')).not.toContain('pulse');
    expect(appFiles('pulse').join(' ')).not.toContain('chronicles');
});

it('selects only consuming applications for shared helpers, fixtures and data', () => {
    const union = (...names) => [...new Set(names.flatMap(appFiles))].sort();
    expect(files(plan('usecases/src/shared/building-massing.ts'))).toEqual(union('shadows', 'urbane'));
    expect(files(plan('usecases/test/fixtures/local-data.ts'))).toEqual(union('niteroi', 'shadows'));
    for (const [data, ...owners] of [['noise_manhattan_clean.csv', 'provenance', 'urbane'],
        ['shadows-chicago.osm.pbf', 'shadows'], ['chronicles/manifest.json', 'chronicles']]) {
        const tests = files(plan('usecases/public/data/' + data));
        expect(tests).toContain('usecases/test/vitest/node/integration/public-assets.test.ts');
        expect(tests.filter(file => !file.endsWith('/public-assets.test.ts'))).toEqual(union(...owners));
    }
    expect(plan('usecases/vite.config.mjs').tests).toEqual(suite.filter(t => t.file.startsWith('usecases/')));
});

it('reserves automatic complete runs for release and preserves direct edits alongside shared inputs', () => {
    for (const path of ['package-lock.json', 'unknown/input']) {
        expect(plan(path).tests).toEqual(coreSuite());
        expect(plan(path).checkPackages).toBe(true);
        const mixed = files(plan(path, 'usecases/src/taxivis/main.ts'));
        expect(mixed).toContain('usecases/test/vitest/node/integration/taxivis-assets.test.ts');
        expect(mixed.some(file => file.includes('urbane'))).toBe(false);
    }
    for (const path of ['test/owners.mjs', '.github/workflows/ci.yml']) {
        const tests = files(plan(path));
        expect(tests.every(file => file.startsWith('test/vitest/node/'))).toBe(true);
        expect(tests.some(file => file.endsWith('/ci-policy.test.mjs'))).toBe(true);
    }
    for (const paths of [[], ['MEMORY.md'], ['tutorial/index.html'], ['autk-compute/src/index.ts']]) {
        expect(planChanges({ paths }, { full: true })).toMatchObject({ tests: suite, checkPackages: true });
    }
});

it('distinguishes ordinary reports from package contracts and release instructions', () => {
    expect(plan('.doc/next/notes.md', 'test/EXECUTION.md', 'MEMORY.md')).toMatchObject({
        tests: [], build: [], types: [], checkPackages: false,
    });
    expect(files(plan('autk/README.md')).some(f => f.endsWith('/readme.test.ts'))).toBe(true);
    expect(plan('autk-ui/package.json').checkPackages).toBe(true);
    expect(files(plan('.doc/NPM-RELEASE.md')).some(f => f.endsWith('/release.test.ts'))).toBe(true);
});

it('runs a changed test alone and deduplicates overlapping reasons', () => {
    const file = 'autk-map/test/vitest/node/unit/terrain-seams.test.ts';
    expect(files(plan(file))).toEqual([file]);
    expect(plan(file).build).toEqual(['autk-core', 'autk-map']);
    const paths = files(plan(file, 'autk-map/src/map.ts', 'autk-ui/src/dom.ts'));
    expect(paths).toContain(file);
    expect(new Set(paths).size).toBe(paths.length);
});
