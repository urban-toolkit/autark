import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { checks } from '../../../check/verify.mjs';
import { parse } from 'yaml';
import { expect, it, onTestFinished } from 'vitest';
import { packageDirs, releaseChecks, requireReleaseChecks } from '../../../../.github/scripts/release.mjs';
import { installConsumer } from '../../../../.github/scripts/test-package-isolation.mjs';

const workflow = name => parse(readFileSync('.github/workflows/' + name + '.yml', 'utf8'));
const ci = workflow('ci');
const release = workflow('verify-release');
const verify = release.jobs.verify;
const ciStep = name => ci.jobs.verify.steps.find(step => step.name === name);
const step = name => verify.steps.find(step => step.name === name);
const run = { id: 123, head_sha: 'a'.repeat(40), run_attempt: 2 };
const job = {
    name: verify.name, run_id: run.id, head_sha: run.head_sha, run_attempt: run.run_attempt,
    status: 'completed', conclusion: 'success',
    steps: releaseChecks.map(name => ({ name, status: 'completed', conclusion: 'success' })),
};

it('keeps affected runs separate from the full release workflow', () => {
    expect(ci.on.push.branches).toEqual(['main']);
    expect(ci.on.pull_request.branches).toEqual(['main']);
    expect(Object.keys(ci.on).sort()).toEqual(['pull_request', 'push', 'workflow_dispatch']);
    expect(JSON.stringify(ci)).not.toMatch(/check:release|NPM_RELEASE_ENABLED|npm-packages-|npm-release\//);
    for (const name of ['Find the last verified main ancestor', 'Verify main']) {
        expect(ciStep(name).if).toBe("github.event_name != 'pull_request'");
    }
    expect(ciStep('Verify pull request').run).toBe('npm run check:pr -- --ci');
    expect(ciStep('Verify main').run).toBe('npm run check:main -- --ci');
    expect(Object.keys(release.on)).toEqual(['workflow_dispatch']);
    expect(verify.if).toBe("github.ref == 'refs/heads/main' && vars.NPM_RELEASE_ENABLED == 'true'");
    expect(workflow('publish').on).toEqual({
        workflow_run: { workflows: [release.name], types: ['completed'], branches: ['main'] },
    });
    expect(step('Run complete release verification')).toMatchObject({
        id: 'complete', run: 'npm run check:release -- --ci',
    });
    const full = { full: true, total: 1, browsers: true, tests: [{}], checkPackages: true };
    const commands = profile => checks(profile, full).map(args => args.join(' '));
    expect(commands('release')).toEqual([
        'make lint', 'make typecheck', 'npm exec -- playwright install chromium --only-shell firefox webkit',
        'npm run test:coverage', 'npm run test:benchmark -- release-benchmark.webgpu.ts',
        'npm run validate:packages', 'npm run pack:packages', 'npm run test:packages -- --vite-browser --browser',
    ]);
    for (const profile of ['pr', 'main']) {
        expect(checks(profile, { tests: [] })).toEqual([]);
        expect(checks(profile, { tests: [{}] })).toEqual([['npm', 'run', 'test:affected', '--', '--ci-plan']]);
        expect(checks(profile, { tests: [{}], checkPackages: true })).toContainEqual(
            ['npm', 'run', 'test:packages', '--', '--vite-browser']);
        expect(() => checks(profile, full)).toThrow();
    }
    expect(() => checks('release', { ...full, total: 2 })).toThrow();
    const upload = step('Upload fully verified release archives');
    expect(upload.if).toContain("steps.complete.outputs.verified == 'release'");
    expect(upload.with['if-no-files-found']).toBe('error');
    expect(verify.steps.filter(s => s.with?.path === '.cache/npm-release/')).toEqual([upload]);
    expect(verify.steps.filter(s => releaseChecks.includes(s.name)).map(s => s.name)).toEqual(releaseChecks);
    for (const name of ['publish', 'finalize-release']) {
        const { jobs } = workflow(name);
        expect(jobs.candidate.steps[0].with['fetch-depth']).toBe(0);
        expect(jobs.candidate.steps.some(s => s.run === 'node .github/scripts/resolve-release-run.mjs')).toBe(true);
        expect((jobs.stage ?? jobs.tags).needs).toBe('candidate');
    }
});

it('requires one complete successful job for the exact run, attempt and commit', () => {
    expect(() => requireReleaseChecks(run, [job])).not.toThrow();
    for (const change of [{ run_id: 7 }, { run_attempt: 1 }, { head_sha: 'b'.repeat(40) },
        { conclusion: 'failure' }, { steps: [] }, { steps: [...job.steps, job.steps[0]] }]) {
        expect(() => requireReleaseChecks(run, [{ ...job, ...change }])).toThrow();
    }
    for (const name of releaseChecks) {
        const partial = job.steps.map(s => s.name === name ? { ...s, conclusion: 'skipped' } : s);
        expect(() => requireReleaseChecks(run, [{ ...job, steps: partial }])).toThrow(name);
    }
});

it('resolves the exact release attempt on main and rejects an unrelated commit or stale trigger', () => {
    const cwd = mkdtempSync(join(tmpdir(), 'autark-candidate-'));
    onTestFinished(() => rmSync(cwd, { recursive: true, force: true }));
    const env = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1',
        GITHUB_EVENT_NAME: 'workflow_run', GITHUB_OUTPUT: join(cwd, 'outputs'), GITHUB_REPOSITORY: 'owner/project',
        GH_TOKEN: 'fixture', CI_RUN_ID: String(run.id), CI_RUN_ATTEMPT: String(run.run_attempt) };
    const options = { cwd, env, encoding: 'utf8', stdio: 'pipe' };
    const git = (...args) => execFileSync('git', args, options).trim();
    git('init', '-q', '-b', 'main');
    git('remote', 'add', 'origin', cwd);
    git('config', 'user.name', 'Test');
    git('config', 'user.email', 'test@example.invalid');
    function commit(version) {
        for (const dir of packageDirs) {
            mkdirSync(join(cwd, dir), { recursive: true });
            writeFileSync(join(cwd, dir, 'package.json'), JSON.stringify({ name: '@urban-toolkit/' + dir, version }));
        }
        git('add', ...packageDirs);
        git('commit', '-qm', version);
        return git('rev-parse', 'HEAD');
    }
    commit('1.0.0');
    git('switch', '-qc', 'other');
    const other = commit('1.1.0');
    git('switch', '-q', 'main');
    const sha = commit('2.0.0');
    git('commit', '--allow-empty', '-qm', 'later change');
    const resolver = resolve('.github/scripts/resolve-release-run.mjs');
    const inspect = (head, attempt = run.run_attempt) => {
        const data = { ...run, head_sha: head, name: release.name, path: '.github/workflows/verify-release.yml',
            head_repository: { full_name: env.GITHUB_REPOSITORY }, head_branch: 'main', event: 'workflow_dispatch',
            status: 'completed', conclusion: 'success' };
        const responses = {
            [run.id]: data,
            [run.id + '/attempts/' + run.run_attempt + '/jobs']: { jobs: [{ ...job, head_sha: head }] },
        };
        const mock = 'globalThis.fetch = async url => Response.json((' + JSON.stringify(responses) + ')[url.split("/runs/")[1]])';
        execFileSync(process.execPath, ['--import', 'data:text/javascript,' + encodeURIComponent(mock), resolver],
            { ...options, env: { ...env, CI_HEAD_SHA: head, CI_RUN_ATTEMPT: String(attempt) } });
    };
    expect(() => inspect(other)).toThrow(/merge-base/);
    expect(() => inspect(sha, 1)).toThrow(/changed after the staging trigger/);
    inspect(sha);
    expect(readFileSync(env.GITHUB_OUTPUT, 'utf8')).toBe(
        'sha=' + sha + '\nrun_id=123\nrun_attempt=2\nartifact=npm-packages-123-2\nhas_release=true\n');
}, 15000);

if (process.platform !== 'win32') {
    it('runs the shebang-free pnpm launcher with strict isolation flags', () => {
        const dir = mkdtempSync(join(tmpdir(), 'autark-launcher-'));
        onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
        writeFileSync(join(dir, 'pnpm'), 'echo "$@" > args\n', { mode: 0o755 });
        installConsumer('pnpm', dir, { PATH: dir });
        expect(readFileSync(join(dir, 'args'), 'utf8')).toContain('install --ignore-scripts --config.hoist=false --config.shamefully-hoist=false');
    });
}
