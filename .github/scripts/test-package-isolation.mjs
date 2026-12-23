import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';

// npm can install pnpm 12 as a shell launcher without a shebang. macOS
// rejects a direct spawn of that launcher with ENOEXEC, including on Node 22.
export function installConsumer(manager, cwd, env = process.env) {
  const options = { cwd, env, stdio: 'inherit' };
  if (manager === 'pnpm') {
    const args = ['install', '--ignore-scripts', '--config.hoist=false', '--config.shamefully-hoist=false', '--reporter=append-only'];
    if (process.platform !== 'win32') return execFileSync('/bin/sh', ['-c', 'pnpm "$@"', 'pnpm', ...args], options);
    return execFileSync('pnpm', args, options);
  }
  return execFileSync('npm', ['install', '--ignore-scripts', '--no-audit', '--no-fund', '--install-strategy=nested'], options);
}

/** Install each package alone; nested npm or non-hoisted pnpm prevents accidental type/dependency hoisting. */
export function testPackageIsolation(root, artifacts, manifest, manager = 'npm') {
  const overrides = Object.fromEntries(manifest.packages.map(pkg => [pkg.name, `file:${resolve(artifacts, pkg.filename)}`]));
  for (const pkg of manifest.packages) {
    const consumer = mkdtempSync(resolve(tmpdir(), 'autark-single-package-'));
    try {
      writeFileSync(resolve(consumer, 'package.json'), JSON.stringify({ private: true, type: 'module',
        dependencies: { [pkg.name]: overrides[pkg.name] },
        ...(manager === 'pnpm' ? {} : { overrides }),
      }));
      if (manager === 'pnpm') {
        writeFileSync(resolve(consumer, 'pnpm-workspace.yaml'), JSON.stringify({ packages: [], overrides, hoist: false, shamefullyHoist: false }));
      }
      console.log(`Checking ${pkg.name} alone with ${manager === 'pnpm' ? 'non-hoisted pnpm' : 'nested npm'}.`);
      installConsumer(manager, consumer);
      if (pkg.name !== '@urban-toolkit/autk') {
        for (const other of manifest.packages) {
          if (other.name === pkg.name || other.name === '@urban-toolkit/autk-core') continue;
          if (existsSync(resolve(consumer, 'node_modules', other.name))) throw new Error(`${pkg.name} unexpectedly installed ${other.name}`);
        }
      }
      writeFileSync(resolve(consumer, 'index.mts'), `
        import * as esm from '${pkg.name}';
        import cjs = require('${pkg.name}');
        const sameDeclarations: typeof esm = cjs;
        export { sameDeclarations };
      `);
      writeFileSync(resolve(consumer, 'index.cts'), `import pkg = require('${pkg.name}'); export const api = pkg;`);
      for (const module of ['Node16', 'NodeNext']) {
        writeFileSync(resolve(consumer, 'tsconfig.json'), JSON.stringify({ compilerOptions: {
          target: 'ES2022', module, moduleResolution: module, strict: true, noEmit: true, skipLibCheck: false,
          types: [], ignoreDeprecations: '6.0',
        }, include: ['index.mts', 'index.cts'] }));
        execFileSync(process.execPath, [resolve(root, 'node_modules/typescript/bin/tsc'), '-p', resolve(consumer, 'tsconfig.json')],
          { cwd: consumer, stdio: 'inherit' });
      }
      writeFileSync(resolve(consumer, 'check.mjs'), `
        import { strict as assert } from 'node:assert';
        import { createRequire } from 'node:module';
        const require = createRequire(import.meta.url);
        const esm = await import('${pkg.name}');
        const cjs = require('${pkg.name}');
        assert.deepEqual(Object.keys(esm).sort(), Object.keys(cjs).sort());
        for (const key of Object.keys(esm)) assert.equal(esm[key], cjs[key], key);
        ${pkg.name === '@urban-toolkit/autk-core' ? `
          esm.registerCrs('AUTARK:ISOLATED', '+proj=utm +zone=18 +datum=WGS84 +units=m +no_defs');
          assert.equal(cjs.isSupportedCrs('AUTARK:ISOLATED'), true);
          assert(cjs.createCoordinateTransform('EPSG:4326', 'AUTARK:ISOLATED')([-74, 40.7]).every(Number.isFinite));
          const shapes = { type: 'FeatureCollection', features: [{ type: 'Feature', id: 'one', properties: {},
            geometry: { type: 'Polygon', coordinates: [[[0, 0], [10, 0], [0, 10], [0, 0]]] } }] };
          assert(cjs.TriangulatorPolygons.buildMesh(shapes, [0, 0])[0][0].indices.length > 0);
          assert.equal(esm.computeIntersectingClusterIds(shapes.features).get('one'), 0);
        ` : ''}
      `);
      execFileSync(process.env.AUTK_TEST_NODE ?? process.execPath, [resolve(consumer, 'check.mjs')], { cwd: consumer, stdio: 'inherit' });
    } finally {
      rmSync(consumer, { recursive: true, force: true });
    }
  }
}

if (process.argv[1]?.endsWith('test-package-isolation.mjs')) {
  const artifacts = resolve('.cache/npm-release');
  testPackageIsolation(process.cwd(), artifacts, JSON.parse(readFileSync(resolve(artifacts, 'manifest.json'), 'utf8')),
    process.argv.includes('--pnpm') ? 'pnpm' : 'npm');
}
