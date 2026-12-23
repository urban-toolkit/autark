import { execFileSync } from 'node:child_process';
import { globSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { root, select } from './catalog.mjs';

export const libraries = ['autk-core', 'autk-db', 'autk-map', 'autk-compute', 'autk-plot', 'autk-ui', 'autk'];
const packages = new Set(libraries);
const apps = ['chronicles', 'niteroi', 'provenance', 'pulse', 'shadows', 'taxivis', 'urbane'];
const application = app => 'usecases/src/' + app;
const normalize = path => path.replaceAll('\\', '/');

// These files document decisions and do not supply executable test inputs.
export function isProjectDocument(path) {
    return ['AGENTS.md', 'MEMORY.md', 'test/EXECUTION.md'].includes(path) ||
        /^\.doc\/(next|archive)\/.*\.(md|csv)$/.test(path);
}

// Compare committed, staged and unstaged work with a common ancestor. Disabling rename
// detection gives both sides of moves, even when a file switches owners.
export function changes({ base, staged = false, cwd = root } = {}) {
    const git = (...args) => execFileSync('git', args, {
        cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 32 * 1024 * 1024,
    });
    try {
        const ref = git('rev-parse', '--verify', '--end-of-options', (base ?? 'HEAD') + '^{commit}').trim();
        const from = base ? git('merge-base', ref, 'HEAD').trim() : ref;
        const tracked = git('diff', '--no-renames', '--name-only', '-z', ...(staged ? ['--cached'] : []), from, '--');
        const extra = staged ? '' : git('ls-files', '--others', '--exclude-standard', '-z');
        return { from, paths: [...new Set((tracked + extra).split('\0').filter(Boolean))].sort() };
    } catch {
        return { paths: [], fallback: 'Git comparison unavailable' };
    }
}

// Applications also consume CSS, HTML and files read through URLs. Keep all tests
// for an affected application together, including tests that span several apps.
function consumers() {
    const graph = new Map(libraries.map(name => [name, new Set()]));
    for (const path of globSync('usecases/src/**/*.{ts,js,html,css,wgsl}', { cwd: root })) {
        const owner = normalize(path).split('/')[2];
        const source = readFileSync(join(root, path), 'utf8');
        for (const [, name] of source.matchAll(/@urban-toolkit\/(autk(?:-[a-z]+)?)\b/g)) {
            const targets = graph.get(name);
            if (!targets) continue;
            if (apps.includes(owner)) targets.add(application(owner));
            else targets.add('usecases');
        }
    }
    return graph;
}

function memberships(test) {
    const owner = test.file.split('/')[0];
    const areas = new Set([owner]);
    if (owner !== 'usecases') return areas;
    const source = readFileSync(join(root, test.file), 'utf8');
    for (const app of apps) {
        if (test.file.includes(app) || source.includes('src/' + app + '/')) areas.add(application(app));
    }
    if (test.file.includes('chicago-pbf')) areas.add(application('shadows'));
    if (test.file.includes('niteroi-pbf')) areas.add(application('niteroi'));
    return areas;
}

export function planChanges({ paths, fallback }, { broad = false, full = false } = {}) {
    const suite = select('full');
    const byPath = new Set(suite.map(test => test.file));
    const reasons = new Map();
    const selected = new Set();
    const dependencies = consumers();
    const cityImports = new Set();
    let niteroiGpu = false;
    const edited = new Set(paths.filter(path => byPath.has(path)));
    const areas = new Map(suite.map(test => [test.file, memberships(test)]));
    const add = (reason, match) => {
        const files = suite.filter(match).map(test => test.file);
        if (!files.length) return;
        reasons.set(reason, files.length);
        for (const file of files) selected.add(file);
    };
    let checkPackages = broad || full;
    const everything = reason => {
        checkPackages = true;
        add(reason, () => true);
    };
    if (full || fallback) everything(fallback || 'Full verification requested');
    if (broad) add('Main branch baseline', t => t.environment === 'vitest/node' || t.file.startsWith('autk-ui/'));
    if (edited.size) add('Edited tests', t => edited.has(t.file));
    const affected = new Set();
    const crossChecks = new Set();
    const cityInputs = /\/(?:public|test|scripts)\/|\/(?:config|data|db|geometry|compute-score)\.ts$/;
    const docs = [];
    for (const path of paths) {
        const [owner, folder, name] = path.split('/');
        if (edited.has(path)) continue;
        if (path.endsWith('/package.json') || path.endsWith('/tsconfig.json') || path.includes('/vite.config.')) {
            everything('Workspace configuration');
        } else if (path.startsWith('.doc/RELEASE-') || path === '.doc/NPM-RELEASE.md') {
            checkPackages = true;
            add('Release procedure', t => t.file.endsWith('/release.test.ts'));
        } else if (isProjectDocument(path)) {
            docs.push(path);
        } else if (packages.has(owner)) {
            if (folder === 'test') {
                // Fixtures and deleted tests may also be imported by other modules.
                everything('Shared fixture or changed test inventory');
            } else if (owner === 'autk-core' || folder !== 'src' && folder !== 'README.md') {
                everything('Shared API, build or package metadata');
            } else {
                affected.add(owner);
                affected.add('autk');
                if (folder === 'README.md' || /\/(index|dom)\.ts$/.test(path) || owner === 'autk' || owner === 'autk-db') checkPackages = true;
                if (folder === 'README.md') continue;
                crossChecks.add(owner);
                if (owner === 'autk-ui' || owner === 'autk-map') crossChecks.add('autk/map-ui');
                if (owner === 'autk-db') cityImports.add('usecases');
                // This journey checks the picked road's plotted time series after
                // a DB join and GPU regression. Follow its imports as it evolves.
                if (dependencies.get(owner).has(application('niteroi'))) niteroiGpu = true;
                affected.add('gallery');
                affected.add('tutorial');
                for (const consumer of dependencies.get(owner)) affected.add(consumer);
                if (owner === 'autk-ui' || owner === 'autk') affected.add('usecases');
                if (owner === 'autk-db' && /\/src\/(?:internal|use-cases)\//.test(path)) affected.add('usecases');
            }
        } else if (owner === 'usecases') {
            if (folder === 'src' && apps.includes(name)) {
                affected.add(application(name));
                if (cityInputs.test(path) || name === 'niteroi') cityImports.add(application(name));
            } else if (folder === 'public' && /^usecases\/public\/data\/(?:niteroi|shadows[-_])/.test(path))
                affected.add(application(path.includes('niteroi') ? 'niteroi' : 'shadows'));
            else if (folder === 'public' && /^usecases\/public\/data\/(?:chronicles|pulse|taxivis)\//.test(path))
                affected.add(application(path.split('/')[3]));
            else affected.add('usecases');
            if (folder !== 'src' || !apps.includes(name)) cityImports.add('usecases');
            if (folder === 'public' || folder === 'scripts') affected.add('gallery');
            if (folder === 'public' || folder === 'src' && name === 'shared') affected.add('tutorial');
        } else if (owner === 'gallery' || owner === 'tutorial') {
            affected.add(owner);
            if (owner === 'gallery') {
                // Examples and datasets also supply numerical and visual references.
                if (folder === 'public') everything('Shared gallery data');
                if (folder === 'src') {
                    if (packages.has(name)) affected.add(name);
                    else everything('Shared gallery source');
                }
            }
        } else {
            everything('Shared infrastructure or unclassified path');
        }
    }
    for (const area of affected) {
        add(area, t => {
            const members = areas.get(t.file);
            if (members.has('usecases') && t.group === 'large' && !(niteroiGpu && t.environment === 'vitest/browser') &&
                !cityImports.has('usecases') &&
                ![...members].some(app => cityImports.has(app))) return false;
            return members.has(area) || (area.startsWith('usecases/') && members.has('usecases') && members.size === 1);
        });
    }
    if (crossChecks.size) add('Public integration boundaries', t => {
        if (!t.file.startsWith('test/vitest/') || !t.file.includes('/integration/')) return false;
        const text = readFileSync(join(root, t.file), 'utf8');
        return [...crossChecks].some(name => text.includes('@urban-toolkit/' + name) || text.includes('/' + name + '/test/'));
    });
    if (!selected.size && paths.length > docs.length) everything('No known owner');
    if (checkPackages) add('Package contracts', t => t.file.startsWith('test/vitest/node/integration/') ||
        t.file.includes('/package-validation.test.') || t.file.startsWith('autk/'));
    const tests = suite.filter(t => selected.has(t.file));
    const build = new Set();
    for (const { file } of tests) {
        const owner = file.split('/')[0];
        if (!packages.has(owner) || owner === 'autk') {
            for (const lib of libraries) build.add(lib);
        } else {
            if (owner !== 'autk-ui') build.add('autk-core');
            build.add(owner);
        }
    }
    return {
        tests, build: libraries.filter(name => build.has(name)), checkPackages,
        browsers: tests.some(t => t.environment === 'playwright'),
        reasons: Object.fromEntries(reasons), docs, total: suite.length,
    };
}
