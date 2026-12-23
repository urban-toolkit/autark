import { resolve } from 'path';
import { defineConfig } from 'vite';
import dts from 'vite-plugin-dts';
import { packageFormats } from '../.github/scripts/package-formats.mjs';
import { writePackageDeclarations } from '../.github/scripts/package-declarations.mjs';

export default defineConfig({
  plugins: [packageFormats(import.meta.dirname), (!process.env.AUTK_BUILD_FORMAT || process.env.AUTK_BUILD_FORMAT === 'es') && dts({ include: ['src'], entryRoot: 'src', afterBuild: writePackageDeclarations })],
  build: {
    lib: {
      entry: {
        index: resolve(import.meta.dirname, 'src/index.ts'),
        core: resolve(import.meta.dirname, 'src/core.ts'),
        map: resolve(import.meta.dirname, 'src/map.ts'),
        db: resolve(import.meta.dirname, 'src/db.ts'),
        compute: resolve(import.meta.dirname, 'src/compute.ts'),
        plot: resolve(import.meta.dirname, 'src/plot.ts'),
        'map-ui': resolve(import.meta.dirname, 'src/map-ui.ts'),
        ui: resolve(import.meta.dirname, 'src/ui.ts'),
      },
    },
    copyPublicDir: false,
    sourcemap: true,
  },
});
