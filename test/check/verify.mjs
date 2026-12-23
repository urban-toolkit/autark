import { execFileSync } from 'node:child_process';
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pnpm, toolchain } from './tools.mjs';

export function checks(profile, plan) {
    const full = profile === 'release';
    if (!['pr', 'main', 'release'].includes(profile)) throw new Error('Unknown verification profile');
    if (profile !== 'pr' && (!plan.tests.length || !plan.checkPackages))
        throw new Error('Missing main branch checks');
    if (full && (!plan.total || plan.tests.length !== plan.total || !plan.full || !plan.browsers))
        throw new Error('Incomplete release selection');
    const steps = [];
    if (plan.tests.length) {
        steps.push(['make', 'lint'], ['make', 'typecheck']);
        if (plan.browsers) steps.push(['npm', 'exec', '--', 'playwright', 'install', 'chromium', '--only-shell', 'firefox', 'webkit']);
        if (full) {
            steps.push(['npm', 'run', 'test:coverage'], ['npm', 'run', 'test:benchmark', '--', 'release-benchmark.webgpu.ts']);
        } else steps.push(['npm', 'run', 'test:affected', '--', '--ci-plan', '--built']);
    }
    if (plan.checkPackages) {
        steps.push(['npm', 'run', 'validate:packages'], ['npm', 'run', 'pack:packages'],
            ['npm', 'run', 'test:packages', '--', '--vite-browser', ...(full ? ['--browser'] : [])]);
    }
    return steps;
}

// Shared execution for an isolated local checkout and the Actions checkout.
// Only Actions uploads artifacts. This function never stages or publishes.
export function verify(profile, base, tools = resolve('.cache/verification/tools')) {
    const env = toolchain(tools);
    const sha = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
    if (env.GITHUB_SHA && env.GITHUB_SHA !== sha) throw new Error('Unexpected verification revision');
    env.GITHUB_SHA = sha;
    env.BASE_SHA = base ?? '';
    env.VERIFICATION_PROFILE = profile;
    const run = ([command, ...args], context = env) => {
        console.log('\n' + [command, ...args].join(' '));
        execFileSync(command, args, { env: context, stdio: 'inherit' });
    };
    run(['npm', 'ci']);
    run(['npm', 'run', 'test:plan', '--', '--verification']);
    const plan = JSON.parse(readFileSync('.cache/tests/plan.json', 'utf8'));
    if (plan.sha !== sha || plan.profile !== profile) throw new Error('Unexpected verification plan');
    for (const step of checks(profile, plan)) run(step);
    if (plan.checkPackages) {
        run(['npm', 'exec', '--yes', '--package=pnpm@' + pnpm, '--', 'node', '.github/scripts/test-packages.mjs', '--pnpm'],
            toolchain(tools, true));
    }
    writeFileSync('.cache/tests/verified.json', JSON.stringify({ sha, profile, base }));
    if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, 'verified=' + profile + '\n');
    console.log('Verified ' + profile + ' at ' + sha);
}

if (import.meta.main) {
    const [profile, base, tools] = process.argv.slice(2);
    verify(profile, base, tools);
}
