import { defineConfig } from '@playwright/test';

const galleryPort = Number(process.env.AUTK_GALLERY_PORT ?? 4180);
if (!Number.isInteger(galleryPort) || galleryPort < 1 || galleryPort > 65535) throw new Error('Invalid AUTK_GALLERY_PORT.');
const gallery = `http://127.0.0.1:${galleryPort}`;
const tutorial = 'http://127.0.0.1:4181';
const e2eProject = process.env.AUTK_E2E_PROJECT || process.env.AUTK_LOCAL_E2E;
export default defineConfig({
    forbidOnly: true,
    outputDir: '../.cache/e2e',
    workers: 1,
    timeout: 60000,
    use: {
        launchOptions: {
            ...(process.env.CHROME_BIN ? { executablePath: process.env.CHROME_BIN } : { channel: 'chrome' }),
            args: ['--enable-unsafe-webgpu'],
        },
        viewport: { width: 1200, height: 900 },
        // Network snapshots can race teardown of large DuckDB WASM responses.
        trace: { mode: 'retain-on-failure', snapshots: false, screenshots: true },
        reducedMotion: 'reduce',
        colorScheme: 'light',
    },
    projects: [
        { name: 'gallery', testDir: '../gallery/test/playwright', use: { baseURL: gallery } },
        { name: 'tutorial', testDir: '../tutorial/test/playwright', use: { baseURL: tutorial, viewport: { width: 1366, height: 900 } } },
    ],
    webServer: [
        ...(e2eProject === 'tutorial' ? [] : [{
            cwd: process.cwd(),
            command: `node node_modules/vite/bin/vite.js --config gallery/test/playwright/vite.config.mjs --host 127.0.0.1 --port ${galleryPort} --strictPort`,
            url: gallery + '/gallery/index.html',
        }]),
        ...(e2eProject === 'gallery' ? [] : [{
            cwd: process.cwd(),
            command: 'node node_modules/vite/bin/vite.js build --config tutorial/vite.config.mjs --outDir ../.cache/tutorial-preview --emptyOutDir && node node_modules/vite/bin/vite.js preview --config tutorial/vite.config.mjs --outDir ../.cache/tutorial-preview --host 127.0.0.1 --port 4181 --strictPort',
            url: tutorial + '/index.html',
            env: { PLAYWRIGHT: 'true' },
        }]),
    ],
});
