import { spawnSync } from 'node:child_process';
import { appendFile, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { catalog, root, select } from './catalog.mjs';
import { inspectResults } from './results.mjs';
import { affected, buildFor } from './affected.mjs';

const [mode, ...filters] = process.argv.slice(2);
const all = mode === 'full' || mode === 'coverage';
const coverage = mode === 'coverage';
const groups = ['unit', 'integration', 'large', 'browser', 'webgpu', 'e2e'];
if (mode === 'inventory') {
    console.table(catalog().map(({ group, environment, file }) => ({ group, environment, file })));
    process.exit(0);
}
if (!all && ![...groups, 'fast', 'benchmark', 'plan', 'affected', 'dev', 'task'].includes(mode)) throw new Error('Unknown test group ' + mode);
if (all && filters.length) throw new Error('Full runs cannot be filtered');
let selected, local;
if (mode === 'dev' || mode === 'task') {
    const { prepareLocal } = await import('./local.mjs');
    local = prepareLocal(mode, filters);
    if (!local) process.exit(0);
    selected = local.tests;
} else if (mode === 'plan' || mode === 'affected') {
    const built = filters.includes('--built');
    const plan = affected(filters.filter(arg => arg !== '--built'));
    if (mode === 'plan' || !plan.tests.length) process.exit(0);
    if (!built) buildFor(plan);
    selected = plan.tests;
} else {
    selected = select(mode).filter(({ file }) => filters.every(filter => file.includes(filter)));
}
if (!selected.length) throw new Error('No matching tests');
if (all) {
    for (const group of groups) {
        if (!selected.some(test => test.group === group)) throw new Error('Empty required group ' + group);
    }
}

// Playwright only registers pixel comparisons on macOS.
if (process.platform !== 'darwin') {
    selected = selected.filter(t => !t.file.endsWith('/visual.spec.ts'));
    if (!selected.length) throw new Error('Visual comparisons require macOS Chromium');
}
const dir = join(root, '.cache/tests', mode);
const raw = join(dir, 'raw');
await rm(dir, { recursive: true, force: true });
await mkdir(dir, { recursive: true });
await writeFile(join(dir, 'inventory.json'), JSON.stringify(selected, null, 2));
const summary = [];
const files = environment => selected.filter(test => test.environment === environment).map(test => test.file);
const fromRoot = file => join(root, file);

// Keep each runner's native details, and use a common summary for comparisons between runs.
async function run(name, args, format = 'process', paths = [], cwd = root, env = {}) {
    const output = join(dir, name + '.json');
    const start = performance.now();
    if (format === 'vitest') args.push('--reporter=default', '--reporter=json', '--outputFile.json=' + output);
    if (format === 'playwright') env.PLAYWRIGHT_JSON_OUTPUT_FILE = output;
    if (coverage && format === 'playwright') env.AUTK_BROWSER_COVERAGE = raw;
    console.log('\nRunning ' + name);
    const child = spawnSync(process.execPath, args, { cwd, stdio: 'inherit', env: { ...process.env, ...env } });
    const row = { name, durationMs: Math.round(performance.now() - start), status: 'failed' };
    summary.push(row);
    try {
        if (child.error) throw child.error;
        if (format !== 'process') {
            const data = JSON.parse(await readFile(output, 'utf8'));
            const { stats, errors } = inspectResults(format, data, paths);
            Object.assign(row, stats);
            if (errors.length) throw new Error(errors.join('\n'));
        }
        if (child.status !== 0) throw new Error('Exit ' + (child.signal ?? child.status));
        row.status = 'passed';
    } catch (error) {
        row.error = error.message;
        console.error(name, row.error);
        process.exitCode = 1;
    }
    await writeFile(join(dir, 'summary.json'), JSON.stringify(summary, null, 2));
}

for (const [environment, config] of [['node', 'vitest.config.mjs'], ['browser', 'vitest.browser.config.mjs']]) {
    const paths = files('vitest/' + environment);
    if (!paths.length) continue;
    await run('vitest-' + environment, ['node_modules/vitest/vitest.mjs', 'run', '--config', config,
        ...(coverage ? ['--coverage'] : [])], 'vitest', paths, root,
        { AUTK_TEST_INVENTORY: join(dir, 'inventory.json'), AUTK_TEST_GROUP: mode, AUTK_EXAMPLE_FILE: '' });
}
for (const [name, cwd, config] of [['ui', fromRoot('autk-ui'), 'playwright.config.ts'], ['e2e', root, 'test/playwright.config.ts']]) {
    const paths = files('playwright').filter(file => file.startsWith('autk-ui/') === (name === 'ui'));
    if (!paths.length) continue;
    const grep = local?.grep ? ['--grep', local.grep] : [];
    const projects = new Set(paths.map(file => file.split('/')[0]));
    const env = { AUTK_LOCAL_E2E: local && name === 'e2e' && projects.size === 1 ? [...projects][0] : '' };
    await run(name, [fromRoot('node_modules/@playwright/test/cli.js'), 'test', '--config', config,
        '--reporter=list,json', ...grep, ...paths], 'playwright', paths, cwd, env);
}
for (const file of files('benchmark')) {
    const args = ['--expose-gc', file];
    if (file.endsWith('benchmark-facades.mjs')) {
        if (!process.env.AUTK_CORE_BASELINE) throw new Error('Set AUTK_CORE_BASELINE to the previous Core bundle');
        args.push(process.env.AUTK_CORE_BASELINE);
    }
    await run(file.split('/').at(-1), args);
}
console.table(summary);
if (local && !process.exitCode) local.finish();
if (process.env.GITHUB_STEP_SUMMARY) {
    const rows = summary.map(s => [s.name, s.status, s.passed, s.failed, s.skipped, s.durationMs].join(' | '));
    await appendFile(process.env.GITHUB_STEP_SUMMARY, [
        '### ' + mode + ' (' + selected.length + ' files)', '',
        'Runner | Status | Passed | Failed | Skipped | Time (ms)', '--- | --- | ---: | ---: | ---: | ---:', ...rows, '',
    ].join('\n'));
}
console.log('Reports in ' + relative(root, dir));
if (coverage && !process.exitCode) {
    const { coverageReport } = await import('./coverage/report.mjs');
    await coverageReport(dir);
    await rm(raw, { recursive: true, force: true });
}
