import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished } from 'vitest';
import { pushes } from '../../../check/push.mjs';
import { cacheKey, githubRepository, releaseEnabled } from '../../../check/local.mjs';

const zero = '0'.repeat(40);
const tip = '1'.repeat(40);
const update = (sha, destination) => 'HEAD ' + sha + ' refs/' + destination + ' ' + zero + '\n';

it('checks destination refs and each distinct revision, including new branches, force pushes and tags', () => {
    const second = '2'.repeat(40);
    const input = update(tip, 'heads/a') + update(tip, 'heads/b') +
        update(second, 'heads/b').replace(zero, tip) + update(tip, 'heads/main') +
        update(second, 'tags/v1') + update(zero, 'heads/removed');
    expect(pushes(input, () => 'main')).toEqual([
        { profile: 'pr', target: tip }, { profile: 'pr', target: second },
        { profile: 'main', target: tip }, { profile: 'release', target: second },
    ]);
    expect(pushes(update(tip, 'heads/main'), () => 'release')[0].profile).toBe('release');
    expect(() => pushes('malformed input', () => 'pr')).toThrow();
    expect(releaseEnabled(undefined)).toBe(true);
    expect(githubRepository('git@github.com:urban-toolkit/autark.git')).toBe('urban-toolkit/autark');
    expect(githubRepository('https://github.com/urban-toolkit/autark')).toBe('urban-toolkit/autark');
    expect(githubRepository('file:///tmp/local')).toBeUndefined();
});

it('invalidates local success when the profile, revision, base, merged tree or environment changes', () => {
    const input = ['pr', tip, 'base', 'tree', ['darwin', 'browser']];
    for (const i of input.keys()) expect(cacheKey(input.with(i, 'different'))).not.toBe(cacheKey(input));
});

function repository() {
    const cwd = mkdtempSync(join(tmpdir(), 'autark-hook-'));
    onTestFinished(() => rmSync(cwd, { recursive: true, force: true }));
    const env = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' };
    const options = { cwd, env, encoding: 'utf8', stdio: 'pipe' };
    const git = (...args) => execFileSync('git', args, options).trim();
    git('init', '-q', '-b', 'main');
    git('config', 'user.name', 'Test');
    git('config', 'user.email', 'test@example.invalid');
    const write = (path, data) => writeFileSync(join(cwd, path), data);
    const commit = () => {
        git('add', '-A');
        git('commit', '-qm', 'fixture');
        return git('rev-parse', 'HEAD');
    };
    cpSync('test/check', join(cwd, 'test/check'), { recursive: true });
    write('.gitignore', '.cache/\n');
    // Record what was actually checked, without running a nested copy of the suite.
    write('test/check/verify.mjs', `
        import { execFileSync } from 'node:child_process';
        import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
        const [profile, base] = process.argv.slice(2);
        const sha = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
        console.log('fixture', profile, readFileSync('value', 'utf8'), readFileSync('base', 'utf8'));
        const value = readFileSync('value', 'utf8');
        if (value === 'fail') {
            mkdirSync('.cache/tests', { recursive: true });
            mkdirSync('.cache/e2e', { recursive: true });
            writeFileSync('.cache/e2e/error-context.md', 'failure');
            process.exit(1);
        }
        if (value === 'unfinished') process.exit(0);
        mkdirSync('.cache/tests', { recursive: true });
        writeFileSync('.cache/tests/verified.json', JSON.stringify({ profile, base, sha }));
    `);
    write('value', 'original');
    write('base', 'original');
    commit();
    const install = () => execFileSync(process.execPath, ['test/check/install.mjs'], options);
    const invoke = (input, url = cwd) => spawnSync(join(cwd, '.git/hooks/pre-push'), ['fixture', url],
        { ...options, input, env: { ...env, GIT_DIR: '.git', GIT_WORK_TREE: cwd } });
    return { cwd, options, git, write, commit, install, invoke };
}

it('uses the last verified main ancestor and requires full checks when release status is enabled or unknown', () => {
    const { cwd, options, git, write, commit, install, invoke } = repository();
    install();
    const base = git('rev-parse', 'HEAD');
    write('value', 'untested');
    commit();
    write('value', 'ready');
    const head = commit();
    // Answer only repository-variable and CI-history queries. No GitHub access.
    write('gh', `#!/bin/sh
case "$2" in
  repos/owner/project/actions/variables/NPM_RELEASE_ENABLED) echo "$FLAG" ;;
  repos/owner/project/actions/workflows/ci.yml/runs*) echo "${head}"; echo "${tip}"; echo "${base}" ;;
  *) exit 1 ;;
esac
`);
    chmodSync(join(cwd, 'gh'), 0o755);
    options.env.PATH = cwd + ':' + options.env.PATH;
    for (const flag of ['false', 'true', '']) {
        options.env.FLAG = flag;
        const result = invoke(update(head, 'heads/main'), 'https://github.com/owner/project.git');
        expect(result.status, result.stderr).toBe(0);
        expect(result.stdout).toContain(flag === 'false'
            ? 'Checking main at ' + head + ' against ' + base : 'Checking release at ' + head);
    }
}, 15000);

it('checks the outgoing commit merged with current main and blocks failed or incomplete runs', () => {
    const { cwd, git, write, commit, install, invoke } = repository();
    install();
    install();
    git('switch', '-qc', 'topic');
    write('value', 'outgoing');
    const good = commit();
    write('value', 'fail');
    const bad = commit();
    write('value', 'unfinished');
    const incomplete = commit();
    git('switch', '-q', 'main');
    write('base', 'updated');
    commit();
    write('value', 'uncommitted');
    const status = git('status', '--porcelain');
    const run = () => invoke(update(good, 'heads/topic'));
    const first = run();
    expect(first.status, first.stderr).toBe(0);
    expect(first.stdout).toContain('fixture pr outgoing updated');
    expect(run().stdout).toContain('Reusing successful');
    expect(invoke(update(bad, 'heads/topic')).status).not.toBe(0);
    expect(readFileSync(join(cwd, '.cache/verification/reports/pr/e2e/error-context.md'), 'utf8')).toBe('failure');
    expect(invoke(update(bad, 'heads/topic')).status).not.toBe(0);
    expect(invoke(update(incomplete, 'heads/topic')).status).not.toBe(0);
    expect(git('status', '--porcelain')).toBe(status);
    write('base', 'moved');
    git('commit', '-qm', 'advance main', '--', 'base');
    expect(run().stdout).toContain('fixture pr outgoing moved');
    write('value', 'conflicting edit');
    commit();
    expect(run().status).not.toBe(0);
}, 30000);

it('checks local uncommitted edits without modifying the index or overwriting an existing hook', () => {
    const { cwd, options, git, write, install } = repository();
    write('.git/hooks/pre-push', 'existing');
    expect(install).toThrow();
    expect(readFileSync(join(cwd, '.git/hooks/pre-push'), 'utf8')).toBe('existing');
    write('value', 'staged');
    git('add', 'value');
    write('value', 'working');
    const output = execFileSync(process.execPath, ['test/check/cli.mjs', 'pr', '--base=HEAD'], options);
    expect(output).toContain('fixture pr working original');
    expect(git('show', ':value')).toBe('staged');
    expect(git('status', '--porcelain')).toBe('MM value');
});
