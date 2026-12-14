import { copyFileSync } from 'node:fs';
import { resolve } from 'path';
import { defineConfig } from 'vite';
import dts from 'vite-plugin-dts';
import { writePackageDeclarations } from '../.github/scripts/package-declarations.mjs';
import { packageFormats } from '../.github/scripts/package-formats.mjs';

function copyStylesheets() {
  return {
    name: 'autk-ui-copy-css',
    writeBundle() {
      for (const file of ['tokens.css', 'styles.css']) {
        copyFileSync(resolve(import.meta.dirname, 'src', file), resolve(import.meta.dirname, 'dist', file));
      }
    },
  };
}

export default defineConfig({
  plugins: [
    packageFormats(import.meta.dirname),
    copyStylesheets(),
    (!process.env.AUTK_BUILD_FORMAT || process.env.AUTK_BUILD_FORMAT === 'es') && dts({ afterBuild: writePackageDeclarations }),
  ],
  build: {
    lib: {
      entry: {
        index: resolve(import.meta.dirname, 'src/index.ts'),
        dom: resolve(import.meta.dirname, 'src/dom.ts'),
      },
    },
    copyPublicDir: false,
    sourcemap: true,
  },
});
