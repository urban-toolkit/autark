import { checkCode } from './affected.mjs';
import { performance } from 'node:perf_hooks';
import { checkpoint, localBuilds, snapshot } from './local-cache.mjs';
import { planChanges } from './impact.mjs';

export function prepareLocal(mode, args) {
    const start = performance.now();
    let base;
    for (const arg of args) {
        if (arg.startsWith('--base=') && arg.length > 7 && !base) base = arg.slice(7);
        else if (!['--plan', '--fresh', '--list'].includes(arg)) throw new Error('Unknown option ' + arg);
    }
    const fresh = args.includes('--fresh');
    const state = checkpoint('.cache/tests/' + mode + '/checkpoint.json', snapshot(base), fresh);
    const plan = planChanges({ paths: state.paths });
    console.log(mode + ' selected ' + plan.tests.length + ' test files for ' + state.paths.length + ' pending paths.');
    for (const [reason, count] of Object.entries(plan.reasons)) console.log('  ' + reason + ' (' + count + ')');
    if (plan.build.length) console.log('Required builds: ' + plan.build.join(', '));
    if (plan.types.length) console.log('Typecheck: ' + plan.types.join(', '));
    if (args.includes('--list') || args.includes('--plan')) {
        for (const test of plan.tests) console.log(test.file);
    }
    if (args.includes('--plan') || !state.paths.length) return;
    state.begin();
    const verifyBuilds = localBuilds(plan.build, fresh);
    if (plan.tests.length) checkCode(plan);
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
