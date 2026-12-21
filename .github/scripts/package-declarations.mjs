import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { writeEsmDeclarationPaths } from './esm-declarations.mjs';

/** Share one declaration identity between ESM and CommonJS consumers, including mixed-format applications. */
export function writePackageDeclarations(emittedFiles) {
  // Another build can already have replaced the entry on disk with the ESM
  // re-export below. Copying that stub into index.d.cts makes it export itself.
  const declarations = writeEsmDeclarationPaths(emittedFiles);
  for (const [file, source] of declarations) {
    if (!file.endsWith('.d.ts')) continue;
    const text = source.replace(/(['"])(\.[^'"]+)\.js\1/g, '$1$2.cjs$1');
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
