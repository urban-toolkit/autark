 

import { resolve } from 'path';
import { defineConfig } from 'vite';
import dts from 'vite-plugin-dts';
import { writePackageDeclarations } from '../.github/scripts/package-declarations.mjs';
import { packageFormats } from '../.github/scripts/package-formats.mjs';

export default defineConfig({
  // Published declarations must reference the core package, not its workspace source.
  plugins: [
    packageFormats(import.meta.dirname),
    (!process.env.AUTK_BUILD_FORMAT || process.env.AUTK_BUILD_FORMAT === 'es') &&
      dts({ include: ['src'], entryRoot: 'src', afterBuild: writePackageDeclarations }),
  ],
  build: {
    lib: {
      entry: resolve(import.meta.dirname, 'src/index.ts'),
    },
    copyPublicDir: false,
    sourcemap: true
  },
});
