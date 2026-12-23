import { cpSync, copyFileSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'path';
import { defineConfig, type Plugin } from 'vite';
import dts from 'vite-plugin-dts';
import { writePackageDeclarations } from '../.github/scripts/package-declarations.mjs';
import { packageFormats } from '../.github/scripts/package-formats.mjs';

function copyStylesheets(): Plugin {
  return {
    name: 'autk-ui-copy-css',
    buildStart() {
      for (const file of [
        'styles.css',
        'fonts',
        ...readdirSync(resolve(import.meta.dirname, 'src/styles')).map((name) => 'styles/' + name),
      ]) {
        this.addWatchFile(resolve(import.meta.dirname, 'src', file));
      }
    },
    writeBundle() {
      const source = (file: string) => resolve(import.meta.dirname, 'src', file);
      cpSync(source('fonts'), resolve(import.meta.dirname, 'dist/fonts'), { recursive: true });
      copyFileSync(source('styles/tokens.css'), resolve(import.meta.dirname, 'dist/tokens.css'));
      const styles = readFileSync(source('styles.css'), 'utf8').replace(
        /@import '\.\/(styles\/[^']+\.css)';/g,
        (_, file: string) =>
          file === 'styles/tokens.css' ? "@import './tokens.css';" : readFileSync(source(file), 'utf8'),
      );
      writeFileSync(resolve(import.meta.dirname, 'dist/styles.css'), styles);
    },
  };
}

export default defineConfig({
  plugins: [
    packageFormats(import.meta.dirname),
    copyStylesheets(),
    (!process.env.AUTK_BUILD_FORMAT || process.env.AUTK_BUILD_FORMAT === 'es') &&
      dts({ tsconfigPath: './tsconfig.build.json', entryRoot: 'src', afterBuild: writePackageDeclarations }),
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
