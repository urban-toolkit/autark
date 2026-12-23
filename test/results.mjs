import { resolve } from 'node:path';
import { root } from './catalog.mjs';

// The native exit code cannot detect a file silently dropped during collection.
export function inspectResults(format, data, files) {
    const vitest = format === 'vitest';
    const actual = vitest
        ? data.testResults.map(result => resolve(result.name))
        : data.suites.map(suite => resolve(data.config.rootDir, suite.file));
    const missing = files.filter(file => !actual.includes(resolve(root, file)));
    const stats = vitest
        ? { passed: data.numPassedTests, failed: data.numFailedTests, skipped: data.numPendingTests, todo: data.numTodoTests }
        : { passed: data.stats.expected, failed: data.stats.unexpected, skipped: data.stats.skipped, flaky: data.stats.flaky };
    const errors = [];
    if (missing.length) errors.push('Missing selected files: ' + missing.join(', '));
    if (!stats.passed || stats.failed || stats.flaky) errors.push('Empty, failing or flaky result');
    if (stats.skipped || stats.todo) errors.push('Unexpected skipped or unfinished tests');
    return { stats, errors };
}
