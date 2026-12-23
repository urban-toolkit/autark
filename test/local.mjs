import { execFileSync } from 'node:child_process';
import { performance } from 'node:perf_hooks';
import { checkpoint, localBuilds, snapshot } from './local-cache.mjs';
import { localPlan } from './local-plan.mjs';

export function prepareLocal(mode, args) {
    const start = performance.now();
    let base;
    for (const arg of args) {
        if (arg.startsWith('--base=') && arg.length > 7 && !base) base = arg.slice(7);
        else if (!['--plan', '--fresh', '--list'].includes(arg)) throw new Error('Unknown option ' + arg);
    }
    const fresh = args.includes('--fresh');
    const state = checkpoint('.cache/tests/' + mode + '/checkpoint.json', snapshot(base), fresh);
    const plan = localPlan(mode, state.paths);
    console.log(mode + ' selected ' + plan.tests.length + ' test files for ' + state.paths.length + ' pending paths.');
    for (const note of plan.notes) console.log(note);
    if (plan.grep) console.log('Playwright title filter: ' + plan.grep);
    if (plan.build.length) console.log('Required builds: ' + plan.build.join(', '));
    if (plan.types.length) console.log('Typecheck: ' + plan.types.join(', '));
    if (args.includes('--list') || args.includes('--plan')) {
        for (const test of plan.tests) console.log(test.file);
    }
    if (args.includes('--plan') || !state.paths.length) return;
    state.begin();
    const verifyBuilds = localBuilds(plan.build, fresh);
    for (const owner of plan.types) {
        execFileSync(process.execPath, ['node_modules/typescript/bin/tsc', '-p', owner, '--noEmit', '--skipLibCheck'],
            { stdio: 'inherit' });
    }
    const finish = () => {
        state.pass(snapshot(base), verifyBuilds());
        console.log(mode + ' completed in ' + Math.round(performance.now() - start) + ' ms.');
    };
    if (!plan.tests.length) {
        finish();
        return;
    }
    return { ...plan, finish };
}
