import { mergeScriptCovs } from '@bcoe/v8-coverage';
import { createCoverageMap } from '@vitest/istanbul-lib-coverage';
import { convert } from 'ast-v8-to-istanbul';
import { createHash } from 'node:crypto';
import { readFile, readdir, writeFile } from 'node:fs/promises';
import { join, relative, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseAstAsync } from 'vite';

const read = async file => JSON.parse(await readFile(file, 'utf8'));

// V8 ranges refer to generated offsets. Only combine byte-identical transforms before remapping.
async function browserMap(raw) {
    const scripts = new Map();
    for (const file of await readdir(raw)) {
        for (const { source, url, ...entry } of await read(join(raw, file))) {
            // Vite serves ?raw as a string for source viewers. Loading text is not code execution.
            if (new URL(url).searchParams.has('raw')) continue;
            const path = resolve('.' + decodeURIComponent(new URL(url).pathname));
            const key = path + ':' + createHash('sha256').update(source).digest('hex');
            const previous = scripts.get(key);
            const coverage = { ...entry, url: pathToFileURL(path).href };
            scripts.set(key, { source, coverage: previous ? mergeScriptCovs([previous.coverage, coverage]) : coverage });
        }
    }
    const browser = createCoverageMap();
    for (const { source, coverage } of scripts.values()) {
        const encoded = source.match(/sourceMappingURL=data:application\/json;base64,([^\s]+)/)?.[1];
        if (!encoded) throw new Error('Missing browser source map for ' + coverage.url);
        browser.merge(await convert({
            code: source, coverage, ast: parseAstAsync(source), wrapperLength: 0,
            sourceMap: JSON.parse(Buffer.from(encoded, 'base64').toString()),
        }));
    }
    if (!browser.files().length) throw new Error('No browser coverage collected');
    return browser;
}

// Keep the Node executable-line denominator, including uncovered files. Branch and function
// identities can differ across transforms, so those metrics stay in the per-environment reports.
export function combinedLines(node, ...browsers) {
    const files = {};
    const packages = {};
    const total = { executable: 0, node: 0, browser: 0, combined: 0 };
    for (const path of browsers.flatMap(browser => browser.files())) {
        if (!node.data[path]) throw new Error('Browser source missing from Vitest coverage: ' + path);
    }
    for (const path of node.files().sort()) {
        const lines = node.fileCoverageFor(path).getLineCoverage();
        const web = browsers.map(browser => browser.data[path]?.getLineCoverage() ?? {});
        const stats = { executable: 0, node: 0, browser: 0, combined: 0 };
        const missed = [];
        for (const [line, hits] of Object.entries(lines)) {
            stats.executable++;
            if (hits) stats.node++;
            const covered = web.some(map => map[line]);
            if (covered) stats.browser++;
            if (hits || covered) stats.combined++;
            else missed.push(Number(line));
        }
        const file = relative(process.cwd(), path).split(sep).join('/');
        files[file] = { ...stats, missed };
        const area = packages[file.split('/')[0]] ??= { executable: 0, node: 0, browser: 0, combined: 0 };
        for (const key of Object.keys(total)) {
            total[key] += stats[key];
            area[key] += stats[key];
        }
    }
    return { total, packages, files };
}

export async function coverageReport(dir) {
    const node = createCoverageMap(await read(join(dir, 'node/coverage-final.json')));
    const browser = createCoverageMap(await read(join(dir, 'vitest-browser/coverage-final.json')));
    const playwright = await browserMap(join(dir, 'raw'));
    const summary = combinedLines(node, browser, playwright);
    await writeFile(join(dir, 'playwright.json'), JSON.stringify(playwright));
    await writeFile(join(dir, 'lines.json'), JSON.stringify(summary, null, 2));
    console.table(Object.entries({ ...summary.packages, total: summary.total }).map(([area, counts]) => ({
        area, ...counts, percent: counts.executable ? (100 * counts.combined / counts.executable).toFixed(1) : '–',
    })));
    console.log('Coverage saved in ' + relative(process.cwd(), dir));
}
