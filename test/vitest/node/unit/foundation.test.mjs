import { expect, it } from 'vitest';
import { catalog, classify, select } from '../../../catalog.mjs';
import { checkGpuResult } from '../../../fixtures/gpu-result.ts';
import { createCoverageMap } from '@vitest/istanbul-lib-coverage';
import { combinedLines } from '../../../coverage/report.mjs';

it('partitions correctness tests and keeps benchmarks out of full runs', () => {
    const groups = ['unit', 'integration', 'large', 'browser', 'webgpu', 'e2e'];
    const paths = entries => entries.map(t => t.file).sort();
    const all = catalog();
    expect(new Set(paths(all)).size).toBe(all.length);
    expect(paths(select('full'))).toEqual(paths(groups.flatMap(group => select(group))));
    expect(paths(select('fast'))).toEqual(paths([...select('unit'), ...select('integration')]));
    expect(select('full').some(t => t.file.includes('/benchmarks/'))).toBe(false);
    expect(paths(select('coverage'))).toEqual(paths(select('full')));
    expect(() => classify('autk/test/misplaced.test.ts')).toThrow();
    expect(() => classify('autk-ui/test/playwright/behavior/editor.test.ts')).toThrow();
    expect(() => classify('autk-map/test/vitest/browser/dom/terrain.webgpu.ts')).toThrow();
    expect(() => classify('test/vitest/node/unknown/missing.test.mjs')).toThrow();
    expect(select('e2e').every(t => t.environment === 'playwright')).toBe(true);
    expect(paths(select('e2e'))).toContain('tutorial/test/playwright/e2e/pages.spec.ts');
    expect(select('webgpu').every(t => t.environment === 'vitest/browser')).toBe(true);
});

it('includes the scientific references, external classifier and large real-data checks', () => {
    const names = group => select(group).map(t => t.file.split('/').at(-1));
    expect(names('webgpu')).toEqual(expect.arrayContaining(['reference.webgpu.ts', 'classifier.webgpu.ts']));
    expect(names('large')).toEqual(expect.arrayContaining([
        'niteroi-pbf.test.ts', 'chicago-pbf.test.ts', 'urbane-pbf.test.ts', 'lower-manhattan.test.ts', 'lower-manhattan-areas.test.ts', 'monaco.test.ts',
        'package-validation.test.ts', 'niteroi-identity.webgpu.ts',
    ]));
    expect(names('integration')).toContain('overpass.test.mjs');
});

it('rejects invalid GPU results even when evaluation completed', () => {
    for (const result of [null, {}, [], { status: 'failed' }, { errors: 1 }, { passed: [] }, { passed: false }, { checks: [] }])
        expect(() => checkGpuResult(result)).toThrow();
    for (const result of [{ checks: ['pixels'] }, { passed: ['PCA'] }, { errors: 0, heldOut: 513 }])
        expect(() => checkGpuResult(result)).not.toThrow();
});

it('counts overlapping covered lines once and retains uncovered source lines', () => {
    function map(hits) {
        const loc = line => ({ start: { line, column: 0 }, end: { line, column: 1 } });
        return createCoverageMap({ 'example.ts': {
            path: 'example.ts', statementMap: { 0: loc(1), 1: loc(2), 2: loc(3), 3: loc(4) },
            s: hits, fnMap: {}, branchMap: {}, f: {}, b: {},
        } });
    }
    const summary = combinedLines(map([1, 2, 0, 0]), map([0, 1, 0, 0]), map([0, 1, 1, 0]));
    expect(summary.total).toEqual({ executable: 4, node: 2, browser: 2, combined: 3 });
    expect(summary.files['example.ts'].missed).toEqual([4]);
});

it('rejects incomplete, pending and flaky reports even with a successful process status', async () => {
    const { inspectResults } = await import('../../../results.mjs');
    const node = { testResults: [{ name: 'one.ts' }], numPassedTests: 1, numFailedTests: 0, numPendingTests: 0, numTodoTests: 0 };
    expect(inspectResults('vitest', node, ['one.ts']).errors).toEqual([]);
    expect(inspectResults('vitest', node, ['one.ts', 'two.ts']).errors).toContain('Missing selected files: two.ts');
    for (const change of [{ numPassedTests: 0 }, { numPendingTests: 1 }, { numTodoTests: 1 }, { numFailedTests: 1 }])
        expect(inspectResults('vitest', { ...node, ...change }, ['one.ts']).errors).toHaveLength(1);
    const web = { config: { rootDir: 'test' }, suites: [{ file: '../gallery/a.spec.ts' }],
        stats: { expected: 1, unexpected: 0, skipped: 0, flaky: 1 } };
    expect(inspectResults('playwright', web, ['gallery/a.spec.ts']).errors).toHaveLength(1);
    web.stats.flaky = 0;
    expect(inspectResults('playwright', web, ['gallery/a.spec.ts']).errors).toEqual([]);
});
