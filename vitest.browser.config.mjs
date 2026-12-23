import { playwright } from '@vitest/browser-playwright';
import { autarkDbAssets } from '@urban-toolkit/autk-db/vite';
import { defineConfig } from 'vitest/config';
import glsl from 'vite-plugin-glsl';
import { suiteFiles, root } from './test/catalog.mjs';

export default defineConfig({
    root,
    plugins: [glsl(), autarkDbAssets()],
    optimizeDeps: { include: ['highlight.js/lib/core', 'highlight.js/lib/languages/typescript', '@duckdb/duckdb-wasm',
        '@osmix/pbf', '@urban-toolkit/autk-db > apache-arrow', 'd3', 'd3-dsv', 'geotiff', 'polyclip-ts', 'suncalc'] },
    define: { 'import.meta.env.VITE_AUTK_RECORD': JSON.stringify(process.env.AUTK_RECORD ?? '') },
    test: {
        include: process.env.AUTK_EXAMPLE_FILE ? [process.env.AUTK_EXAMPLE_FILE] : suiteFiles('vitest/browser'),
        fileParallelism: false,
        testTimeout: 60000,
        browser: {
            enabled: true,
            headless: true,
            viewport: { width: 1280, height: 900 },
            provider: playwright({ launchOptions: {
                ...(process.env.CHROME_BIN ? { executablePath: process.env.CHROME_BIN } : { channel: 'chrome' }),
                args: ['--enable-unsafe-webgpu'],
            } }),
            instances: [{ browser: 'chromium' }],
        },
        coverage: {
            provider: 'v8',
            include: ['autk*/src/**/*.ts', 'usecases/src/**/*.ts', 'gallery/src/**/*.ts'],
            exclude: ['**/*.d.ts', '**/node_modules/**', '**/._*'],
            reportsDirectory: '.cache/tests/coverage/vitest-browser',
            reporter: ['json', 'json-summary', 'text-summary'],
        },
    },
});
