import { galleryRedirects } from '../../redirects.ts';
import { autarkDbAssets } from '@urban-toolkit/autk-db/vite';
import { defineConfig } from 'vite';
import glsl from 'vite-plugin-glsl';

export default defineConfig({
    cacheDir: '.cache/gallery-tests',
    publicDir: 'gallery/public',
    server: { hmr: false },
    plugins: [glsl(), autarkDbAssets(), galleryRedirects('gallery/')],
    optimizeDeps: {
        entries: ['gallery/src/autk-compute/*.html', 'gallery/src/autk-ui/*.html'],
        include: ['@duckdb/duckdb-wasm'],
    },
});
