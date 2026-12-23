import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { checks } from '../../../check/verify.mjs';
import { parse } from 'yaml';
import { expect, it, onTestFinished } from 'vitest';
import { releaseChecks, requireReleaseChecks } from '../../../../.github/scripts/release.mjs';
import { installConsumer } from '../../../../.github/scripts/test-package-isolation.mjs';

const workflow = name => parse(readFileSync('.github/workflows/' + name + '.yml', 'utf8'));
const ci = workflow('ci');
const verify = ci.jobs.verify;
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
    expect(ci.on.schedule).toHaveLength(1);
    expect(verify.env.FULL_CHECKS).toContain('NPM_RELEASE_ENABLED');
    expect(step('Verify pull request').run).toBe('npm run check:pr -- --ci');
    expect(step('Verify main').run).toBe('npm run check:main -- --ci');
    expect(step('Run complete release verification')).toMatchObject({
        id: 'complete', if: "env.FULL_CHECKS == 'true'", run: 'npm run check:release -- --ci',
    });
    const full = { full: true, total: 1, browsers: true, tests: [{}], checkPackages: true };
    const commands = profile => checks(profile, full).map(args => args.join(' '));
    expect(commands('release')).toEqual([
        'make lint', 'make typecheck', 'npm exec -- playwright install chromium --only-shell firefox webkit',
        'npm run test:coverage', 'npm run test:benchmark -- release-benchmark.webgpu.ts',
        'npm run validate:packages', 'npm run pack:packages', 'npm run test:packages -- --vite-browser --browser',
    ]);
    expect(commands('main')).toContain('npm run test:affected -- --ci-plan --built');
    expect(commands('main')).toContain('npm run test:packages -- --vite-browser');
    expect(checks('pr', { tests: [] })).toEqual([]);
    expect(checks('pr', { tests: [{}] }).map(args => args.join(' '))).toEqual([
        'make lint', 'make typecheck', 'npm run test:affected -- --ci-plan --built',
    ]);
    expect(() => checks('release', { ...full, total: 2 })).toThrow();
    expect(() => checks('main', { ...full, checkPackages: false })).toThrow();
    const upload = step('Upload fully verified release archives');
    expect(upload.if).toContain("env.RELEASE_CHECKS == 'true'");
    expect(upload.if).toContain("env.FULL_CHECKS == 'true'");
    expect(upload.if).toContain("steps.complete.outputs.verified == 'release'");
    expect(upload.with['if-no-files-found']).toBe('error');
    expect(verify.steps.filter(s => s.with?.path === '.cache/npm-release/')).toEqual([upload]);
    expect(verify.steps.filter(s => releaseChecks.includes(s.name)).map(s => s.name)).toEqual(releaseChecks);
    for (const name of ['publish', 'finalize-release']) {
        const { jobs } = workflow(name);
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

if (process.platform !== 'win32') {
    it('runs the shebang-free pnpm launcher with strict isolation flags', () => {
        const dir = mkdtempSync(join(tmpdir(), 'autark-launcher-'));
        onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
        writeFileSync(join(dir, 'pnpm'), 'echo "$@" > args\n', { mode: 0o755 });
        installConsumer('pnpm', dir, { PATH: dir });
        expect(readFileSync(join(dir, 'args'), 'utf8')).toContain('install --ignore-scripts --config.hoist=false --config.shamefully-hoist=false');
    });
}
