import { globSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

export const root = resolve(import.meta.dirname, '..');
const purposes = {
    'vitest/node': { unit: 'unit', integration: 'integration', large: 'large' },
    'vitest/browser': { dom: 'browser', rendering: 'webgpu', webgpu: 'webgpu', large: 'large', benchmarks: 'benchmark' },
    playwright: { accessibility: 'browser', behavior: 'browser', visual: 'browser', e2e: 'e2e' },
};

// Directory names are the source of truth. Fixtures and reference generators have no test suffix.
export function classify(file) {
    const match = file.match(/^(?:[\w-]+\/)?test\/(vitest\/node|vitest\/browser|playwright)\/([\w-]+)\//);
    if (!match) throw new Error('Unclassified test: ' + file);
    const [, environment, purpose] = match;
    const gpu = file.endsWith('.webgpu.ts');
    const validName = environment === 'vitest/node' ? /\.test\.(ts|mjs)$/.test(file)
        : environment === 'playwright' ? file.endsWith('.spec.ts')
        : gpu || file.endsWith('.browser.ts');
    if (!validName) throw new Error('Wrong test suffix for ' + environment + ': ' + file);
    const group = purpose === 'integration' && environment === 'vitest/browser'
        ? (gpu ? 'webgpu' : 'browser')
        : purposes[environment][purpose];
    if (typeof group !== 'string') throw new Error('Unknown test directory: ' + file);
    if ((group === 'webgpu' && !gpu) || (group === 'browser' && gpu))
        throw new Error('Wrong browser test directory: ' + file);
    return { file, group, environment };
}

export function catalog() {
    const files = globSync(['*/test', 'test'].map(dir => dir + '/**/*.{test,spec,browser,webgpu}.{ts,mjs}'), { cwd: root });
    const tests = files.map(path => path.replaceAll('\\', '/')).filter(path => !path.includes('/._')).sort().map(classify);
    for (const file of globSync('*/test/benchmarks/*.mjs', { cwd: root })) {
        if (!file.includes('._')) tests.push({ file: file.replaceAll('\\', '/'), group: 'benchmark', environment: 'benchmark' });
    }
    return tests;
}

export function select(group, environment) {
    return catalog().filter(entry => {
        if (environment && entry.environment !== environment) return false;
        if (group === 'fast') return ['unit', 'integration'].includes(entry.group);
        if (group === 'full' || group === 'coverage') return entry.group !== 'benchmark';
        return group === entry.group;
    });
}

export function suiteFiles(environment) {
    const group = process.env.AUTK_TEST_GROUP ?? 'full';
    const inventory = process.env.AUTK_TEST_INVENTORY;
    const entries = inventory ? JSON.parse(readFileSync(inventory, 'utf8')) : select(group);
    const files = entries.filter(entry => entry.environment === environment).map(entry => entry.file);
    if (!files.length) throw new Error(`No ${environment} tests in ${group}`);
    return files;
}
