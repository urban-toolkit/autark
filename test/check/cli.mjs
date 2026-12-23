import { localCheck } from './local.mjs';

const [profile, ...options] = process.argv.slice(2);
if (!['pr', 'main', 'release'].includes(profile)) throw new Error('Unknown verification profile');
if (options.length === 1 && options[0] === '--ci') {
    if (process.env.GITHUB_ACTIONS !== 'true') throw new Error('In-place verification requires GitHub Actions');
    const { verify } = await import('./verify.mjs');
    verify(profile, process.env.BASE_SHA);
} else {
    let base;
    for (const option of options) {
        if (option.startsWith('--base=') && option.length > 7 && profile !== 'release') base = option.slice(7);
        else if (option !== '--fresh') throw new Error('Unexpected argument ' + option);
    }
    localCheck(profile, { base, fresh: options.includes('--fresh') });
}
