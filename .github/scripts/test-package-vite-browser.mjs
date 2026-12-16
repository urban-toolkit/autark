import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { gzipSync } from 'node:zlib';
import { build, preview } from 'vite';
import { withPackageTestChrome } from './package-test-chrome.mjs';

const base = '/autark-ci/';
const importStyles = [
    { name: 'direct', specifier: '@urban-toolkit/autk-db', exportName: 'AutkDb' },
    { name: 'subpath', specifier: '@urban-toolkit/autk/db', exportName: 'AutkDb' },
    { name: 'umbrella', specifier: '@urban-toolkit/autk', exportName: 'db' },
];

function fixtureCode({ specifier, exportName }, deferred) {
    const constructor = exportName === 'db' ? 'db.AutkDb' : 'AutkDb';
    const imports = deferred ? '' : `
import { ${exportName} } from ${JSON.stringify(specifier)};
import { duckdbBundles } from 'virtual:autark-db-assets';`;
    const load = deferred ? `
    const [{ ${exportName} }, { duckdbBundles }] = await Promise.all([
        import(${JSON.stringify(specifier)}), import('virtual:autark-db-assets'),
    ]);` : '';
    return `${imports}
window.queryReady = true;
window.runQuery = async () => {
    const start = performance.now();${load}
    const instance = new ${constructor}();
    try {
        await instance.init({ duckdbBundles });
        const rows = await instance.rawQuery({
            query: 'SELECT 42 AS answer',
            output: { type: 'RETURN_OBJECT' },
        });
        return { rows, queryMs: performance.now() - start };
    } finally {
        await instance.destroy();
    }
};`;
}

function initialJavaScript(output) {
    const chunks = new Map(output.filter(file => file.type === 'chunk').map(file => [file.fileName, file]));
    const entries = [...chunks.values()].filter(chunk => chunk.isEntry);
    assert.equal(entries.length, 1, 'Expected one JavaScript entry for the fixture page');
    const seen = new Set();
    function visit(chunk) {
        if (seen.has(chunk)) return;
        seen.add(chunk);
        for (const name of chunk.imports) {
            const dependency = chunks.get(name);
            assert(dependency, `Missing static JS chunk ${name}`);
            visit(dependency);
        }
    }
    visit(entries[0]);
    return {
        bytes: [...seen].reduce((total, chunk) => total + gzipSync(chunk.code).byteLength, 0),
        hasDatabase: [...seen].some(chunk => chunk.moduleIds.some(id =>
            id.replaceAll('\\', '/').includes('/@urban-toolkit/autk-db/dist/browser.js'))),
    };
}

function assetRequestsPlugin(requests) {
    return {
        name: 'observe-duckdb-assets',
        configurePreviewServer(server) {
            server.middlewares.use((request, response, next) => {
                const pathname = new URL(request.url, 'http://127.0.0.1').pathname;
                if (pathname.includes('/duckdb-')) {
                    response.once('finish', () => requests.push({ pathname, status: response.statusCode }));
                }
                next();
            });
        },
    };
}

async function runFixture(browser, consumer, plugin, style, deferred) {
    const label = `${style.name}/${deferred ? 'deferred' : 'eager'}`;
    const htmlFile = resolve(consumer, 'vite-db-fixture.html');
    writeFileSync(htmlFile, '<!doctype html><title>Autark packed database check</title><script type="module" src="./vite-db-fixture.js"></script>');
    writeFileSync(resolve(consumer, 'vite-db-fixture.js'), fixtureCode(style, deferred));
    const outDir = resolve(consumer, 'vite-db-output', label);
    const { output } = await build({
        root: consumer, base, configFile: false, logLevel: 'error', plugins: [plugin()],
        build: { outDir, rolldownOptions: { input: htmlFile, output: { strictExecutionOrder: true } } },
    });
    const initial = initialJavaScript(output);
    assert.equal(initial.hasDatabase, !deferred, `${label}: unexpected DB inclusion in initial JS`);

    const assets = output.filter(file => file.type === 'asset' && /\/duckdb-/.test(file.fileName))
        .map(file => file.fileName);
    for (const variant of ['mvp', 'eh']) {
        for (const pattern of [new RegExp(`/duckdb-${variant}-.+\\.wasm$`),
            new RegExp(`/duckdb-browser-${variant}\\.worker-.+\\.js$`)]) {
            assert.equal(assets.filter(file => pattern.test(file)).length, 1, `${label}: expected one asset matching ${pattern}`);
        }
    }

    const requests = [];
    const server = await preview({
        root: consumer, base, configFile: false, logLevel: 'error',
        build: { outDir }, preview: { host: '127.0.0.1' }, plugins: [assetRequestsPlugin(requests)],
    });
    const { send, openPage, browserErrors } = browser;
    let browserContextId;
    const firstError = browserErrors.length;
    try {
        const { port } = server.httpServer.address();
        ({ browserContextId } = await send('Target.createBrowserContext'));
        const { targetId } = await send('Target.createTarget', { url: 'about:blank', browserContextId });
        const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
        await send('Runtime.enable', {}, sessionId);
        await openPage(`http://127.0.0.1:${port}${base}vite-db-fixture.html`, sessionId);
        const before = await send('Runtime.evaluate', {
            expression: '({ ready: window.queryReady, loadMs: performance.getEntriesByType("navigation")[0].loadEventEnd })',
            returnByValue: true,
        }, sessionId);
        assert.equal(before.result.value?.ready, true, `${label}: app did not finish initial loading`);
        assert.deepEqual(requests, [], `${label}: DuckDB sidecars requested before initialization`);

        const result = await send('Runtime.evaluate', { expression: 'window.runQuery()', awaitPromise: true, returnByValue: true }, sessionId);
        assert(!result.exceptionDetails, result.exceptionDetails?.exception?.description ?? result.exceptionDetails?.text);
        assert.deepEqual(result.result.value.rows, [{ answer: 42 }], `${label}: incorrect query result`);
        const successful = requests.filter(request => request.status === 200).map(request => request.pathname);
        for (const suffix of [/\.worker-.+\.js$/, /\.wasm$/]) {
            assert(successful.some(path => path.startsWith(base) && assets.includes(path.slice(base.length)) && suffix.test(path)),
                `${label}: expected successful ${suffix} request`);
        }
        return {
            import: style.specifier,
            timing: deferred ? 'deferred' : 'eager',
            initialGzipBytes: initial.bytes,
            loadMs: Math.round(before.result.value.loadMs),
            queryMs: Math.round(result.result.value.queryMs),
        };
    } catch (error) {
        throw new Error(`${label}: ${error.message}\nAsset requests: ${JSON.stringify(requests)}\n${browserErrors.slice(firstError).join('\n')}`,
            { cause: error });
    } finally {
        try {
            if (browserContextId) await send('Target.disposeBrowserContext', { browserContextId });
        } finally {
            await server.close();
        }
    }
}

export async function testPackageViteBrowser(consumer) {
    // Import the plugin from the unpacked npm artifact, alongside its matching sidecars.
    const require = createRequire(resolve(consumer, 'package.json'));
    const config = pathToFileURL(require.resolve('@urban-toolkit/autk-db/vite'));
    const { autarkDbAssets } = await import(config.href);
    await withPackageTestChrome(async browser => {
        const rows = [];
        for (const style of importStyles) {
            for (const deferred of [false, true]) rows.push(await runFixture(browser, consumer, autarkDbAssets, style, deferred));
        }
        console.table(rows);
    });
}
