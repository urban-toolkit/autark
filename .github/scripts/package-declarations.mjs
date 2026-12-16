import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { writeEsmDeclarationPaths } from './esm-declarations.mjs';

/** Share one declaration identity between ESM and CommonJS consumers, including mixed-format applications. */
export function writePackageDeclarations(emittedFiles) {
  writeEsmDeclarationPaths(emittedFiles);
  for (const file of emittedFiles.keys()) {
    if (!file.endsWith('.d.ts')) continue;
    const text = readFileSync(file, 'utf8').replace(/(['"])(\.[^'"]+)\.js\1/g, '$1$2.cjs$1');
    writeFileSync(file.replace(/\.d\.ts$/, '.d.cts'), text);
  }
  const manifest = JSON.parse(readFileSync(resolve('package.json'), 'utf8'));
  for (const [entry, target] of Object.entries(manifest.exports)) {
    if (entry === './umd' || entry.endsWith('.css')) continue;
    if (target.types && !target.types.startsWith('./dist/')) continue;
    const name = entry === '.' ? 'index' : entry.slice(2);
    writeFileSync(resolve('dist', `${name}.d.ts`), `export * from './${name}.cjs';\n`);
  }
}
