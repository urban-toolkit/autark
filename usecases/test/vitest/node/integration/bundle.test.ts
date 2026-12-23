import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { build } from 'vite';
import { expect, it } from 'vitest';
import config from '../../../../vite.config';

it('splits large dependencies and emits one set of DuckDB assets', async () => {
    const root = mkdtempSync(resolve(tmpdir(), 'autark-chunks-'));
    try {
        writeFileSync(resolve(root, 'package.json'), JSON.stringify({ type: 'module' }));
        mkdirSync(resolve(root, 'dist'));
        for (const name of ['a', 'b', 'c']) {
            writeFileSync(resolve(root, `dist/${name}.js`), `export default ${JSON.stringify(name.repeat(210_000))};`);
        }
        writeFileSync(resolve(root, 'entry.js'), `
            import { duckdbBundles } from 'virtual:autark-db-assets';
            import a from './dist/a.js';
            import b from './dist/b.js';
            import c from './dist/c.js';
            console.log(a.length + b.length + c.length);
            console.log(JSON.stringify(duckdbBundles));
        `);
        const result = await build({
            ...config,
            root,
            base: './',
            configFile: false,
            logLevel: 'silent',
            build: {
                ...config.build,
                outDir: 'output',
                copyPublicDir: false,
                rolldownOptions: {
                    ...config.build?.rolldownOptions,
                    input: resolve(root, 'entry.js'),
                },
            },
        });
        const outputs = Array.isArray(result) ? result : [result];
        const duckdbAssets = outputs.flatMap(output => output.output)
            .filter(asset => asset.type === 'asset' && /^assets\/duckdb-/.test(asset.fileName))
            .map(asset => asset.fileName)
            .sort();
        expect(duckdbAssets).toEqual([
            expect.stringMatching(/^assets\/duckdb-browser-eh\.worker-.+\.js$/),
            expect.stringMatching(/^assets\/duckdb-browser-mvp\.worker-.+\.js$/),
            expect.stringMatching(/^assets\/duckdb-eh-.+\.wasm$/),
            expect.stringMatching(/^assets\/duckdb-mvp-.+\.wasm$/),
        ]);
        const chunks = outputs.flatMap(output => output.output).filter(chunk => chunk.type === 'chunk');
        expect(chunks.reduce((size, chunk) => size + Buffer.byteLength(chunk.code), 0)).toBeGreaterThan(600_000);
        expect(chunks.every(chunk => Buffer.byteLength(chunk.code) <= 500_000)).toBe(true);
        const entry = chunks.find(chunk => chunk.isEntry)!;
        const [total, bundlesJson] = execFileSync(process.execPath, [resolve(root, 'output', entry.fileName)], { encoding: 'utf8' }).trim().split('\n');
        expect(total).toBe('630000');
        const referenced = Object.values(JSON.parse(bundlesJson) as Record<string, Record<string, string>>)
            .flatMap(bundle => Object.values(bundle))
            .map(url => {
                const asset = new URL(url);
                expect(existsSync(asset)).toBe(true);
                return asset.pathname.split('/').at(-1)!;
            });
        expect(referenced.sort()).toEqual(duckdbAssets.map(path => path.split('/').at(-1)));
    } finally {
        rmSync(root, { recursive: true, force: true });
    }
});
