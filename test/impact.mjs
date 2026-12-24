import { execFileSync } from 'node:child_process';
import { root, select } from './catalog.mjs';
import { applicationInputs, applicationTests, apps, integrations, libraries } from './owners.mjs';

function isProjectDocument(path) {
    return ['AGENTS.md', 'MEMORY.md', 'README.md', 'test/README.md', 'test/EXECUTION.md'].includes(path) ||
        /^\.doc\/.*\.(md|csv)$/.test(path);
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

// All ordinary entry points pass the same set of paths to this selector.
// A checkpoint changes which paths are pending, never what a path selects.
export function planChanges({ paths, fallback }, { full = false } = {}) {
    const suite = select('full');
    const inventory = new Set(suite.map(test => test.file));
    const selected = new Set();
    const reasons = new Map();
    const docs = [];
    const applications = new Set();
    let checkPackages = full;
    const add = (reason, match) => {
        if (reasons.has(reason)) return;
        const matches = suite.filter(test => match(test.file));
        reasons.set(reason, matches.length);
        for (const { file } of matches) selected.add(file);
    };
    const workspace = name => add(name, file => file.startsWith(name + '/'));
    const shared = reason => {
        checkPackages = true;
        add(reason, file => !file.startsWith('usecases/') && !file.startsWith('tutorial/'));
    };

    if (full) add('Release verification', () => true);
    if (fallback) shared(fallback);
    for (const path of paths) {
        const [owner, folder] = path.split('/');
        if (path.startsWith('.doc/RELEASE-') || path === '.doc/NPM-RELEASE.md') {
            checkPackages = true;
            add('Release procedure', file => file.endsWith('/release.test.ts'));
        } else if (isProjectDocument(path)) {
            docs.push(path);
        } else if (inventory.has(path)) {
            add(path, file => file === path);
        } else if (libraries.includes(owner)) {
            workspace(owner);
            add(owner + ' integrations', file => integrations.get(file)?.includes(owner));
            workspace('gallery');
            if (owner === 'autk' || folder === 'README.md' || folder === 'package.json' ||
                /\/(index|dom)\.ts$/.test(path) || path.includes('/vite.config.')) checkPackages = true;
        } else if (owner === 'gallery' || owner === 'tutorial') {
            workspace(owner);
        } else if (owner === 'usecases') {
            if (folder === 'public' || path.endsWith('/config.ts') || path.endsWith('/shadows/src/data.ts')) {
                add('Public dataset inventory', file => file.endsWith('/public-assets.test.ts'));
            }
            const targets = applicationInputs(path);
            if (targets.length) targets.forEach(app => applications.add(app));
            else workspace('usecases');
        } else if ((owner === 'test' && folder !== 'fixtures') || path.startsWith('.github/workflows/')) {
            add('Verification infrastructure', file => file.startsWith('test/vitest/node/') &&
                !integrations.has(file) && !file.includes('/large/'));
        } else {
            shared('Shared build, fixture or unclassified input');
        }
    }

    if (applications.size) {
        const memberships = new Map(suite.filter(t => t.file.startsWith('usecases/'))
            .map(({ file }) => [file, applicationTests(file)]));
        for (const app of applications) add('usecases/' + app, file => memberships.get(file)?.includes(app));
    }
    const tests = suite.filter(test => selected.has(test.file));
    const code = paths.some(path => !docs.includes(path));
    if (code && !tests.length) throw new Error('No checks selected for changed code.');
    return executionPlan(tests, suite.length, checkPackages, reasons, docs);
}

// Explicit suite runs use the same ownership rules without adding downstream consumers.
export function planSuite(name) {
    const suite = select('full');
    let tests;
    if ([...libraries, 'gallery', 'tutorial'].includes(name)) tests = suite.filter(t => t.file.startsWith(name + '/'));
    else if (name === 'integrations') tests = suite.filter(t => integrations.has(t.file));
    else if (apps.includes(name)) tests = suite.filter(t => t.file.startsWith('usecases/') && applicationTests(t.file).includes(name));
    if (!tests?.length) throw new Error('Unknown or empty test suite: ' + name);
    return executionPlan(tests, suite.length, false, new Map([[name, tests.length]]), []);
}

function executionPlan(tests, total, checkPackages, reasons, docs) {
    const types = new Set();
    const workspaces = [...libraries, 'gallery', 'usecases'];
    const build = new Set();
    for (const { file } of tests) {
        const owner = file.split('/')[0];
        if (workspaces.includes(owner)) types.add(owner);
        if (!libraries.includes(owner) || owner === 'autk' || checkPackages) {
            for (const lib of libraries) build.add(lib);
        } else {
            if (owner !== 'autk-ui') build.add('autk-core');
            build.add(owner);
        }
    }
    if (tests.some(t => t.file.startsWith('test/') && !integrations.has(t.file))) {
        for (const owner of workspaces) types.add(owner);
    }
    return {
        tests, build: libraries.filter(name => build.has(name)), checkPackages,
        types: workspaces.filter(name => types.has(name)),
        browsers: tests.some(t => t.environment === 'playwright'),
        reasons: Object.fromEntries(reasons), docs, total,
    };
}
