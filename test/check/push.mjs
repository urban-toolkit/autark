import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { githubRepository, localCheck, releaseEnabled } from './local.mjs';

export function pushes(input, mainProfile) {
    const jobs = new Map();
    for (const line of input.split(/\r?\n/).filter(Boolean)) {
        const [, sha, destination, previous, ...extra] = line.split(' ');
        if (extra.length || !destination?.startsWith('refs/') ||
            ![sha, previous].every(value => /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(value)))
            throw new Error('Invalid Git pre-push input');
        if (/^0+$/.test(sha)) continue; // Deletions carry no code.
        const profile = destination === 'refs/heads/main' ? mainProfile()
            : destination.startsWith('refs/heads/') ? 'pr' : 'release';
        jobs.set(profile + sha, { profile, target: sha });
    }
    return [...jobs.values()];
}

export function prePush(url) {
    // Git exports the invoking repository's index and object paths to hooks.
    const keys = execFileSync('git', ['rev-parse', '--local-env-vars'], { encoding: 'utf8' });
    for (const key of keys.trim().split('\n')) delete process.env[key];
    const jobs = pushes(readFileSync(0, 'utf8'), () => releaseEnabled(githubRepository(url)) ? 'release' : 'main');
    for (const { profile, target } of jobs) localCheck(profile, { target, url });
}
