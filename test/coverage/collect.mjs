import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

// Use V8 counters without instrumenting the application or changing the pixels under test.
export async function collectCoverage(page, run, workspace = '') {
    const dir = process.env.AUTK_BROWSER_COVERAGE;
    if (!dir) return run();
    await page.coverage.startJSCoverage({ resetOnNavigation: false });
    const result = await run();
    const entries = await page.coverage.stopJSCoverage();
    if (workspace) {
        for (const entry of entries) entry.url = entry.url.replace('/src/', '/' + workspace + '/src/');
    }
    const sources = entries.filter(({ url }) => /^https?:\/\/[^/]+\/(autk(?:-\w+)?|usecases|gallery)\/src\/.+\.ts(?:\?|$)/.test(url));
    if (sources.length) {
        await mkdir(dir, { recursive: true });
        await writeFile(join(dir, randomUUID() + '.json'), JSON.stringify(sources));
    }
    return result;
}
