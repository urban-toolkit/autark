import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, readFileSync, realpathSync } from 'node:fs';
import { basename, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import semver from 'semver';

export const packageDirs = ['autk-core', 'autk-map', 'autk-db', 'autk-plot', 'autk-compute', 'autk-ui', 'autk'];

/** Resolve the release channel and npm dist-tag for a canonical SemVer version. */
export function getReleaseChannel(version) {
    if (typeof version !== 'string' || !semver.valid(version) || semver.valid(version) !== version) {
        throw new Error(`Invalid canonical SemVer release version: ${version}`);
    }
    const prerelease = Boolean(semver.prerelease(version));
    return { prerelease, distTag: prerelease ? 'next' : 'latest' };
}

/** Validate and read release notes before any staging or finalization mutation. */
export function readReleaseNotes(version, root = process.cwd()) {
    const relativePath = `.doc/RELEASE-${version}.md`;
    const file = resolve(root, relativePath);
    if (!existsSync(file)) {
        throw new Error(`Missing release notes file ${relativePath}`);
    }
    const notes = readFileSync(file, 'utf8')
        .split('\n## Release verification')[0]
        .replace(/^Status:.*\n/m, '')
        .trim();
    if (!notes) {
        throw new Error(`Release notes file ${relativePath} is empty`);
    }
    return notes;
}

/** Parse `git ls-remote --tags` output into per-package release tag entries. */
export function parseRemoteReleaseTags(output) {
    const raw = new Map();
    const pattern = /^refs\/tags\/@urban-toolkit\/(autk(?:-[a-z]+)?)@([^^{}\s]+)(\^\{\})?$/;
    for (const line of (output ?? '').split('\n')) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        const [sha, ref] = trimmed.split(/\s+/);
        if (!sha || !ref) continue;
        const match = ref.match(pattern);
        if (!match) continue;
        const [, dir, version, peeled] = match;
        if (!packageDirs.includes(dir) || semver.valid(version) !== version) continue;
        const key = `${dir}@${version}`;
        if (peeled || !raw.has(key)) raw.set(key, { dir, version, commit: sha });
    }
    const byDir = Object.fromEntries(packageDirs.map(dir => [dir, []]));
    for (const entry of raw.values()) byDir[entry.dir].push(entry);
    return byDir;
}

/** List authoritative remote release tags from origin without requiring full git history. */
export function listRemoteReleaseTags(remote = 'origin') {
    const output = execFileSync('git', ['ls-remote', '--tags', remote, 'refs/tags/@urban-toolkit/*'], { encoding: 'utf8' });
    return parseRemoteReleaseTags(output);
}

/**
 * Determine baseline versions for release detection.
 * Prefers the highest remote release tag not pointing to `commit` so multi-commit pushes
 * and finalize retries work reliably; falls back to `fallbackPrevious` when no prior tag exists.
 */
export function resolvePreviousVersions(packages, { commit, remoteTags, fallbackPrevious }) {
    const previous = {};
    for (const pkg of packages) {
        const tags = (remoteTags?.[pkg.dir] ?? []).filter(entry => entry.commit !== commit);
        if (tags.length) {
            tags.sort((a, b) => semver.rcompare(a.version, b.version));
            previous[pkg.dir] = tags[0].version;
        } else {
            previous[pkg.dir] = typeof fallbackPrevious === 'function' ? fallbackPrevious(pkg.dir) : fallbackPrevious?.[pkg.dir];
        }
    }
    return previous;
}

/** Only a successful manual release verification on main can supply archives. */
export function isTrustedReleaseRun(run, repository) {
    return run.name === 'Verify npm release' && run.path === '.github/workflows/verify-release.yml' &&
        run.event === 'workflow_dispatch' && run.head_branch === 'main' &&
        run.head_repository?.full_name === repository &&
        run.status === 'completed' && run.conclusion === 'success' &&
        /^[a-f0-9]{40}$/.test(run.head_sha);
}

// An ordinary main push can be green after running only the affected tests.
// Both release workflows must verify the completed steps of the same attempt.
export const releaseChecks = [
    'Run complete release verification',
    'Upload fully verified release archives',
];

export function requireReleaseChecks(run, jobs) {
    const job = jobs.find(job => job.run_id === run.id && job.run_attempt === run.run_attempt &&
        job.head_sha === run.head_sha && job.status === 'completed' && job.conclusion === 'success' &&
        job.name === 'Verify release candidate and package archives');
    for (const name of releaseChecks) {
        const steps = job?.steps?.filter(step => step.name === name);
        if (steps?.length !== 1 || steps[0].status !== 'completed' || steps[0].conclusion !== 'success')
            throw new Error('Missing successful release check in the selected CI attempt: ' + name);
    }
}

/** Bind tarballs to the exact successful CI attempt and verify contents before any registry mutation. */
export function readReleaseArtifacts(directory, context, root = process.cwd()) {
    const manifest = JSON.parse(readFileSync(resolve(directory, 'manifest.json'), 'utf8'));
    if (manifest.schemaVersion !== 1 || manifest.commit !== context.commit ||
        manifest.runId !== String(context.runId) || manifest.runAttempt !== String(context.runAttempt) ||
        manifest.packages?.length !== packageDirs.length) throw new Error('Artifact manifest does not match the tested CI attempt');
    for (const [index, pkg] of manifest.packages.entries()) {
        if (pkg.dir !== packageDirs[index] || pkg.name !== `@urban-toolkit/${pkg.dir}` ||
            !semver.valid(pkg.version) || semver.valid(pkg.version) !== pkg.version ||
            typeof pkg.filename !== 'string' || basename(pkg.filename) !== pkg.filename || !pkg.filename.endsWith('.tgz')) {
            throw new Error('Invalid package in artifact manifest');
        }
        const file = resolve(directory, pkg.filename);
        if (!realpathSync(file).startsWith(realpathSync(directory) + '/')) throw new Error('Artifact escapes its directory');
        const integrity = `sha512-${createHash('sha512').update(readFileSync(file)).digest('base64')}`;
        if (integrity !== pkg.integrity) throw new Error(`${pkg.name}: tarball integrity mismatch`);
        const packed = JSON.parse(execFileSync('tar', ['-xOf', file, 'package/package.json'], { encoding: 'utf8' }));
        const source = JSON.parse(readFileSync(resolve(root, pkg.dir, 'package.json'), 'utf8'));
        if (JSON.stringify(packed) !== JSON.stringify(source) || packed.name !== pkg.name || packed.version !== pkg.version) {
            throw new Error(`${pkg.name}: packed manifest does not match the tested checkout`);
        }
        for (const [name, version] of Object.entries({ ...packed.dependencies, ...packed.optionalDependencies, ...packed.peerDependencies })) {
            const internal = manifest.packages.find(item => item.name === name);
            if ((internal && version !== internal.version) || /^(?:file:|link:|workspace:)/.test(version)) {
                throw new Error(`${pkg.name}: invalid published dependency ${name}@${version}`);
            }
        }
    }
    return manifest;
}

/** Routine pushes are no-ops; a release commit must explicitly increase package versions. */
export function selectReleasePackages(packages, previous) {
    const selected = packages.filter(pkg => {
        const old = previous[pkg.dir];
        if (!semver.valid(old)) throw new Error(`${pkg.name}: previous version is missing or invalid`);
        if (old === pkg.version) return false;
        if (!semver.gt(pkg.version, old)) throw new Error(`${pkg.name}: release version must increase`);
        return true;
    });
    if (selected.length && (selected.length !== packages.length || new Set(selected.map(pkg => pkg.version)).size !== 1)) {
        throw new Error('Coordinated releases must increase all six packages to the same version');
    }
    return selected;
}

/** Registry failures are fatal; only HTTP 404 represents an absent package. */
export async function readRegistryPackage(name) {
    const response = await fetch(`https://registry.npmjs.org/${encodeURIComponent(name)}`, {
        headers: { Accept: 'application/vnd.npm.install-v1+json' }, signal: AbortSignal.timeout(30_000),
    });
    if (response.status === 404) return { versions: {}, 'dist-tags': {} };
    if (!response.ok) throw new Error(`${name}: npm registry returned HTTP ${response.status}`);
    const data = await response.json();
    if (!data.versions || !data['dist-tags']) throw new Error(`${name}: invalid npm registry response`);
    return data;
}

/** Complete preflight before staging anything or creating any Git tag. */
export async function preflightRelease(packages, { mode, registry = readRegistryPackage, remoteTag, commit }) {
    const results = [];
    for (const pkg of packages) {
        const { prerelease, distTag } = getReleaseChannel(pkg.version);
        const data = await registry(pkg.name);
        const published = data.versions[pkg.version];
        if (published && published.dist?.integrity !== pkg.integrity) {
            throw new Error(`${pkg.name}@${pkg.version}: registry integrity differs from the approved artifact`);
        }
        const latest = data['dist-tags'].latest;
        if (latest && (!semver.valid(latest) || semver.gt(latest, pkg.version))) {
            throw new Error(`${pkg.name}@${pkg.version}: refusing to release behind latest (${latest})`);
        }
        if (prerelease) {
            const next = data['dist-tags'].next;
            if (next && (!semver.valid(next) || semver.gt(next, pkg.version))) {
                throw new Error(`${pkg.name}@${pkg.version}: refusing to release behind next (${next})`);
            }
            if (latest === pkg.version) {
                throw new Error(`${pkg.name}@${pkg.version}: refusing to release prerelease under latest dist-tag`);
            }
            if (mode === 'finalize' && (!published || next !== pkg.version)) {
                throw new Error(`${pkg.name}@${pkg.version}: approve the staged prerelease version with npm 2FA first (next must match)`);
            }
        } else if (mode === 'finalize' && (!published || latest !== pkg.version)) {
            throw new Error(`${pkg.name}@${pkg.version}: approve the staged version with npm 2FA first (latest must match)`);
        }
        const tag = `${pkg.name}@${pkg.version}`;
        const existing = await remoteTag(tag);
        if (existing && existing !== commit) throw new Error(`${tag}: remote tag points to a different commit`);
        if (existing && !published) throw new Error(`${tag}: tag exists before npm approval`);
        results.push({ ...pkg, published: Boolean(published), tagged: Boolean(existing), prerelease, distTag });
    }
    return results;
}

/** Staging is deliberately separate from approval and Git tagging. OIDC cannot inspect pending stages. */
export async function stageRelease(packages, stage, report) {
    for (const pkg of packages) {
        if (pkg.published) {
            report(`${pkg.name}@${pkg.version}: already public; verified integrity, skipping staging.`);
            continue;
        }
        try {
            await stage(pkg);
            report(`${pkg.name}@${pkg.version}: submitted to npm staging (tag: ${pkg.distTag ?? 'latest'}); review and approve with 2FA.`);
        } catch (error) {
            report(`${pkg.name}@${pkg.version}: staging failed. Inspect npm Staged Packages before retrying. Approve existing matching stages or reject them with 2FA; never blindly skip a conflict.`);
            throw error;
        }
    }
}

/** Create the coordinated GitHub Release, or reconcile an existing public release on retries. */
export async function ensureGitHubRelease({ repository, token, version, notes }) {
    if (!repository || !token) throw new Error('GitHub Release requires GITHUB_REPOSITORY and GH_TOKEN');
    const { prerelease } = getReleaseChannel(version);
    const tag = `@urban-toolkit/autk@${version}`;
    const endpoint = `https://api.github.com/repos/${repository}/releases`;
    const headers = { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json',
        'Content-Type': 'application/json', 'X-GitHub-Api-Version': '2022-11-28' };
    const existing = await fetch(`${endpoint}/tags/${encodeURIComponent(tag)}`, {
        headers, signal: AbortSignal.timeout(30_000),
    });
    if (!existing.ok && existing.status !== 404) throw new Error(`GitHub Release lookup returned HTTP ${existing.status}`);
    let url = endpoint;
    let method = 'POST';
    let body = { tag_name: tag, name: `Autark ${version}`, body: notes,
        draft: false, prerelease, make_latest: prerelease ? 'false' : 'true' };
    if (existing.ok) {
        const release = await existing.json();
        const expectedType = prerelease ? 'prerelease' : 'stable release';
        if (release.tag_name !== tag || release.draft || Boolean(release.prerelease) !== prerelease || !Number.isSafeInteger(release.id)) {
            throw new Error(`Existing GitHub Release is not the expected public ${expectedType}`);
        }
        url += `/${release.id}`;
        method = 'PATCH';
        // Preserve any maintainer edits to an already-published release.
        body = prerelease ? { prerelease: true, make_latest: 'false' } : { make_latest: 'true' };
    }
    const response = await fetch(url, { method, headers, body: JSON.stringify(body), signal: AbortSignal.timeout(30_000) });
    if (!response.ok) throw new Error(`GitHub Release update returned HTTP ${response.status}`);
    return response.json();
}

/** Only called after all selected versions have been confirmed public and intact. */
export async function finalizeRelease(packages, createTags, report, createRelease) {
    const missing = packages.filter(pkg => !pkg.tagged).map(pkg => `${pkg.name}@${pkg.version}`);
    if (missing.length) await createTags(missing);
    for (const pkg of packages) report(`${pkg.name}@${pkg.version}: npm approval verified; Git tag ${pkg.tagged ? 'already existed' : 'created'}.`);
    await createRelease();
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
    const mode = process.argv[2];
    if (!['stage', 'finalize'].includes(mode) || process.env.GITHUB_ACTIONS !== 'true' || process.env.NPM_RELEASE_ENABLED !== 'true') {
        throw new Error('Releases are disabled. Only the explicitly enabled GitHub workflow may stage or finalize a release.');
    }
    const directory = resolve(process.argv[3]);
    const context = { commit: process.env.RELEASE_SHA, runId: process.env.RELEASE_RUN_ID, runAttempt: process.env.RELEASE_RUN_ATTEMPT };
    const current = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
    if (current !== context.commit) throw new Error('Checkout does not match tested commit');
    const manifest = readReleaseArtifacts(directory, context);
    const previous = resolvePreviousVersions(manifest.packages, {
        commit: current,
        remoteTags: listRemoteReleaseTags(),
        fallbackPrevious: dir => JSON.parse(execFileSync('git', ['show', `HEAD^:${dir}/package.json`], { encoding: 'utf8' })).version,
    });
    const selected = selectReleasePackages(manifest.packages, previous);
    const report = message => {
        console.log(message);
        if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `- ${message}\n`);
    };
    if (!selected.length) {
        report('No package version changes: nothing to stage or tag.');
    } else {
        const version = selected.find(pkg => pkg.dir === 'autk').version;
        const { prerelease } = getReleaseChannel(version);
        const migrationNotes = readReleaseNotes(version);
        const packages = await preflightRelease(selected, { mode, commit: current,
            remoteTag: tag => {
                const output = execFileSync('git', ['ls-remote', '--tags', 'origin', `refs/tags/${tag}`, `refs/tags/${tag}^{}`], { encoding: 'utf8' }).trim();
                const entries = output ? output.split('\n').map(line => line.split(/\s+/)) : [];
                return entries.find(([, ref]) => ref.endsWith('^{}'))?.[0] ?? entries[0]?.[0] ?? null;
            },
        });
        if (mode === 'stage') {
            await stageRelease(packages, pkg => execFileSync('npm', ['stage', 'publish', resolve(directory, pkg.filename),
                '--access=public', `--tag=${pkg.distTag}`, '--provenance', '--ignore-scripts'], {
                stdio: 'inherit',
                // workflow_run's default GITHUB_SHA can be newer than the tested checkout.
                env: { ...process.env, GITHUB_SHA: current },
            }), report);
        } else {
            const notes = `Install the coordinated toolkit: npm install @urban-toolkit/autk@${version}\n\n` +
                `Published npm artifacts verified against commit ${current} and CI run ${context.runId}.\n\n${migrationNotes}`;
            await finalizeRelease(packages, tags => {
                for (const tag of tags) execFileSync('git', ['tag', tag, current]);
                execFileSync('git', ['push', '--atomic', 'origin', ...tags.map(tag => `refs/tags/${tag}`)], { stdio: 'inherit' });
            }, report, async () => {
                const release = await ensureGitHubRelease({ repository: process.env.GITHUB_REPOSITORY,
                    token: process.env.GH_TOKEN, version, notes });
                report(prerelease ? `GitHub Prerelease published: ${release.html_url}` : `GitHub Release marked Latest: ${release.html_url}`);
            });
        }
    }
}
