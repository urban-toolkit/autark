import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { changes, planChanges } from './impact.mjs';

export function affected(args) {
    if (args.length === 1 && args[0] === '--ci-plan') {
        const saved = JSON.parse(readFileSync('.cache/tests/plan.json', 'utf8'));
        const result = planChanges(saved, { broad: saved.broad, full: saved.full });
        if (!process.env.GITHUB_SHA || saved.sha !== process.env.GITHUB_SHA ||
            JSON.stringify(result.tests) !== JSON.stringify(saved.tests)) throw new Error('CI selection changed after planning');
        return result;
    }
    let base;
    let staged = false, broad = false, full = false, profile, list = false;
    for (const arg of args) {
        if (arg.startsWith('--base=') && arg.length > 7) base = arg.slice(7);
        else if (arg === '--staged') staged = true;
        else if (arg === '--broad') broad = true;
        else if (arg === '--full') full = true;
        else if (arg === '--list') list = true;
        else if (arg === '--verification') {
            profile = process.env.VERIFICATION_PROFILE;
            if (!['pr', 'main', 'release'].includes(profile)) throw new Error('Invalid verification profile');
        }
        else throw new Error('Unknown option ' + arg);
    }
    if (base && staged) throw new Error('Choose --base=<ref> or --staged');
    if (profile) {
        base = process.env.BASE_SHA || undefined;
        broad = profile === 'main';
        full = profile === 'release';
    }
    const diff = changes({ base, staged });
    if (profile && !base && !full) diff.fallback = 'No CI baseline';
    const plan = planChanges(diff, { broad, full });
    mkdirSync('.cache/tests', { recursive: true });
    writeFileSync('.cache/tests/plan.json', JSON.stringify({ ...diff, ...plan, profile, broad, full, sha: process.env.GITHUB_SHA }, null, 2));
    const summary = [
        'Selected ' + plan.tests.length + ' of ' + plan.total + ' correctness files',
        'Changed paths: ' + diff.paths.length + ', documentation only: ' + plan.docs.length,
        'Build: ' + (plan.build.join(', ') || 'none'),
        'Installed-package CI checks: ' + (plan.checkPackages ? 'yes' : 'no'),
        'Groups: ' + (Object.entries(Object.groupBy(plan.tests, test => test.group))
            .map(([group, tests]) => group + ' ' + tests.length).join(', ') || 'none'),
        ...Object.entries(plan.reasons).map(([reason, count]) => '  ' + reason + ' (' + count + ')'),
    ].join('\n');
    console.log(summary);
    if (list) for (const test of plan.tests) console.log(test.file);
    if (profile && process.env.GITHUB_STEP_SUMMARY) {
        appendFileSync(process.env.GITHUB_STEP_SUMMARY, '### Test selection\n\n' + summary.replace(/^/gm, '    ') + '\n');
    }
    return plan;
}

export function buildFor(plan) {
    if (plan.build.includes('autk')) execFileSync('make', ['build'], { stdio: 'inherit' });
    else for (const name of plan.build)
        execFileSync('npm', ['run', 'build', '-w', name], { stdio: 'inherit' });
}
