import { execFileSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import {
    isTrustedReleaseRun, listRemoteReleaseTags, packageDirs, requireReleaseChecks, resolvePreviousVersions, selectReleasePackages,
} from './release.mjs';

const id = process.env.CI_RUN_ID;
const repository = process.env.GITHUB_REPOSITORY;
if (!/^\d+$/.test(id ?? '') || !repository || !process.env.GH_TOKEN) throw new Error('A CI run ID and GitHub API credentials are required');
async function inspect(path = '') {
    const response = await fetch(`https://api.github.com/repos/${repository}/actions/runs/${id}${path}`, {
        headers: { Authorization: `Bearer ${process.env.GH_TOKEN}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' },
        signal: AbortSignal.timeout(30_000),
    });
    if (!response.ok) throw new Error(`Cannot inspect CI run: HTTP ${response.status}`);
    return response.json();
}
const run = await inspect();
if (String(run.id) !== id || !isTrustedReleaseRun(run, repository)) {
    throw new Error('Expected a successful Verify npm release dispatch on main in this repository');
}
if (process.env.GITHUB_EVENT_NAME === 'workflow_run' &&
    (process.env.CI_RUN_ATTEMPT !== String(run.run_attempt) || process.env.CI_HEAD_SHA !== run.head_sha)) {
    throw new Error('Release verification changed after the staging trigger');
}
// Both callers check out trusted main history before inspecting a candidate.
execFileSync('git', ['merge-base', '--is-ancestor', run.head_sha, 'HEAD']);
const { jobs } = await inspect(`/attempts/${run.run_attempt}/jobs`);
requireReleaseChecks(run, jobs);
const packages = packageDirs.map(dir => {
    const manifest = JSON.parse(execFileSync('git', ['show', `${run.head_sha}:${dir}/package.json`], { encoding: 'utf8' }));
    return { dir, name: manifest.name, version: manifest.version };
});
const previous = resolvePreviousVersions(packages, {
    commit: run.head_sha,
    remoteTags: listRemoteReleaseTags(),
    fallbackPrevious: dir => JSON.parse(execFileSync('git', ['show', `${run.head_sha}^:${dir}/package.json`], { encoding: 'utf8' })).version,
});
const hasRelease = selectReleasePackages(packages, previous).length > 0;
const output = `sha=${run.head_sha}\nrun_id=${run.id}\nrun_attempt=${run.run_attempt}\nartifact=npm-packages-${run.id}-${run.run_attempt}\nhas_release=${hasRelease}\n`;
appendFileSync(process.env.GITHUB_OUTPUT, output);
