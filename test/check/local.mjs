import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir, release } from 'node:os';
import { join, resolve } from 'node:path';
import { mainBase } from './base.mjs';

function git(cwd, ...args) {
    return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
}

export function githubRepository(url) {
    return /^(?:https:\/\/github\.com\/|(?:ssh:\/\/)?git@github\.com[:/])([\w.-]+\/[\w.-]+?)(?:\.git)?\/?$/.exec(url)?.[1];
}

export function releaseEnabled(repository) {
    if (repository) {
        try {
            const flag = execFileSync('gh', ['api', 'repos/' + repository + '/actions/variables/NPM_RELEASE_ENABLED',
                '--jq', '.value'], { encoding: 'utf8', timeout: 20000, stdio: ['ignore', 'pipe', 'pipe'] }).trim();
            if (flag.toLowerCase() === 'false') return false;
            if (flag.toLowerCase() === 'true') return true;
        } catch { /* A missing permission must never narrow verification. */ }
    }
    console.log('Release setting unavailable. Running release checks.');
    return true;
}

// The temporary clone owns all index writes and merge objects. Neither the
// user's staging area nor the filesystem of the active checkout is switched.
function snapshot(dir, root, target) {
    const tip = git(root, 'rev-parse', '--verify', '--end-of-options', (target ?? 'HEAD') + '^{commit}');
    git(root, 'clone', '--local', '--shared', '--no-checkout', '--quiet', '--', root, dir);
    git(dir, 'config', 'user.email', 'verification@example.invalid');
    git(dir, 'config', 'user.name', 'Autark verification');
    let revision = tip;
    if (!target) {
        git(dir, 'read-tree', tip);
        git(root, '--git-dir=' + join(dir, '.git'), '--work-tree=' + root, 'add', '-A', '--', '.');
        const tree = git(dir, 'write-tree');
        if (tree !== git(dir, 'rev-parse', tip + '^{tree}'))
            revision = git(dir, 'commit-tree', tree, '-p', tip, '-m', 'Temporary local verification');
    }
    git(dir, 'checkout', '--quiet', '--force', '--detach', revision);
    return tip;
}

function mergeBase(dir, base) {
    const tip = git(dir, 'rev-parse', 'HEAD');
    if (git(dir, 'merge-base', base, tip) === base) return;
    let tree;
    try {
        tree = git(dir, 'merge-tree', '--write-tree', base, tip);
    } catch {
        throw new Error('Cannot merge the proposed revision with main. Resolve conflicts before pushing.');
    }
    const merged = git(dir, 'commit-tree', tree, '-p', base, '-p', tip, '-m', 'Temporary PR verification');
    git(dir, 'checkout', '--quiet', '--detach', merged);
}

function environment() {
    const env = { ...process.env, CI: 'true' };
    for (const key of Object.keys(env)) {
        if (/^(GITHUB_|GH_TOKEN$|npm_|INIT_CWD$|NODE_PATH$|AUTK_TEST_|AUTK_BROWSER_COVERAGE$)/i.test(key)) delete env[key];
    }
    return env;
}

export function cacheKey(input) {
    return createHash('sha256').update(JSON.stringify(input)).digest('hex');
}

function fingerprint(env) {
    const chrome = env.CHROME_BIN || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
    return [process.platform, process.arch, release(), process.version, chrome,
        existsSync(chrome) && statSync(chrome).mtimeMs, env.PLAYWRIGHT_BROWSERS_PATH, env.NODE_OPTIONS,
        env.LANG, Intl.DateTimeFormat().resolvedOptions().timeZone];
}

export function localCheck(profile, { target, url, base: explicitBase, fresh = false } = {}) {
    const root = process.cwd();
    const cache = resolve('.cache/verification');
    const dir = mkdtempSync(join(tmpdir(), 'autark-check-'));
    try {
        const tip = snapshot(dir, root, target);
        const repository = githubRepository(url ?? '');
        let base;
        if (profile === 'pr') {
            if (explicitBase) {
                base = git(root, 'rev-parse', '--verify', '--end-of-options', explicitBase + '^{commit}');
            } else {
                // Do not rely on the developer's potentially stale origin/main.
                const remote = url ?? git(root, 'remote', 'get-url', 'origin');
                try {
                    git(dir, 'fetch', '--quiet', '--no-tags', '--', remote, 'refs/heads/main');
                    base = git(dir, 'rev-parse', 'FETCH_HEAD');
                } catch {
                    throw new Error('Cannot fetch the destination main branch for PR verification.');
                }
            }
            mergeBase(dir, base);
        } else if (profile === 'main') {
            base = explicitBase ? git(root, 'rev-parse', '--verify', '--end-of-options', explicitBase + '^{commit}')
                : mainBase(repository ?? githubRepository(git(root, 'remote', 'get-url', 'origin')), dir);
        }
        const tree = git(dir, 'rev-parse', 'HEAD^{tree}');
        const env = environment();
        const key = cacheKey([profile, tip, base, tree, fingerprint(env)]);
        const receipt = join(cache, key + '.passed');
        console.log('Checking ' + profile + ' at ' + tip + (base ? ' against ' + base : ''));
        const age = existsSync(receipt) ? Date.now() - statSync(receipt).mtimeMs : Infinity;
        if (!fresh && age >= 0 && age < 30 * 60_000 && readFileSync(receipt, 'utf8') === key) {
            console.log('Reusing successful local verification for this revision and base.');
            return;
        }
        rmSync(receipt, { force: true });
        if (!existsSync(join(dir, 'test/check/verify.mjs')))
            throw new Error('The selected revision does not contain the shared verification runner.');
        mkdirSync(cache, { recursive: true });
        execFileSync(process.execPath, ['test/check/verify.mjs', profile, base ?? '', join(cache, 'tools')], {
            cwd: dir, env, stdio: 'inherit',
        });
        const verified = JSON.parse(readFileSync(join(dir, '.cache/tests/verified.json'), 'utf8'));
        if (verified.sha !== git(dir, 'rev-parse', 'HEAD') || verified.profile !== profile || verified.base !== (base ?? ''))
            throw new Error('Incomplete verification for this revision');
        writeFileSync(receipt, key);
    } finally {
        const reports = join(dir, '.cache/tests');
        if (existsSync(reports)) {
            const destination = join(cache, 'reports', profile);
            rmSync(destination, { recursive: true, force: true });
            cpSync(reports, destination, { recursive: true, filter: path => !path.endsWith('/raw') });
            for (const suite of ['ui-browser', 'e2e']) {
                const artifacts = join(dir, '.cache', suite);
                if (existsSync(artifacts)) cpSync(artifacts, join(destination, suite), { recursive: true });
            }
            console.log('Local reports in ' + destination);
        }
        rmSync(dir, { recursive: true, force: true });
    }
}
