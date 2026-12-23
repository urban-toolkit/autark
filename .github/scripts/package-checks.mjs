import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import semver from 'semver';
import path from 'node:path';

const packageDirs = ['autk-core', 'autk-map', 'autk-db', 'autk-plot', 'autk-compute', 'autk-ui', 'autk'];

function fail(message) {
  throw new Error(message);
}

function collectTargets(exportsField, targets = new Set()) {
  if (typeof exportsField === 'string') {
    targets.add(exportsField);
    return targets;
  }
  if (!exportsField || typeof exportsField !== 'object') {
    return targets;
  }
  for (const value of Object.values(exportsField)) {
    collectTargets(value, targets);
  }
  return targets;
}

// The CLI supplies npm's file list. All package rules run against that same list.
export function validatePackages(rootDir, listPackedFiles) {
  const manifests = new Map(packageDirs.map(dir => {
    const manifest = JSON.parse(readFileSync(path.join(rootDir, dir, 'package.json'), 'utf8'));
    return [manifest.name, manifest];
  }));

  for (const dir of packageDirs) {
    const packageDir = path.join(rootDir, dir);
    const manifestPath = path.join(packageDir, 'package.json');
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
    const runtime = { ...manifest.dependencies, ...manifest.optionalDependencies, ...manifest.peerDependencies };
    if (dir === 'autk-ui' && Object.keys(runtime).length) fail('autk-ui: the standalone UI package must remain dependency-free');
    for (const [name, version] of Object.entries(runtime)) {
      if (manifests.has(name) && version !== manifests.get(name).version) {
        fail(`${dir}: ${name} must match workspace version ${manifests.get(name).version}, got ${version}`);
      }
      if (manifests.has(name) && dir !== 'autk' && (name !== '@urban-toolkit/autk-core' || dir === 'autk-core')) {
        fail(`${dir}: functional packages must remain independent; only dependencies on shared core are allowed`);
      }
      if (/^(?:file:|link:|workspace:)/.test(version)) {
        fail(`${dir}: dependency ${name} uses unpublished local reference ${version}`);
      }
    }
    if (!manifest.exports?.['./umd']) fail(`${dir}: missing browser-script entry`);
    if (dir !== 'autk' && dir !== 'autk-ui' && !manifest.dependencies?.['@types/geojson']) {
      fail(`${dir}: published GeoJSON declarations require a direct @types/geojson dependency`);
    }
    if (dir !== 'autk' && dir !== 'autk-core' && dir !== 'autk-ui') {
      const files = dir === 'autk-db' ? ['browser.js', 'node.js', 'autk-db.umd.cjs'] : [`${dir}.js`, `${dir}.umd.cjs`];
      for (const file of files) {
        const code = readFileSync(path.join(packageDir, 'dist', file), 'utf8');
        if (!/(?:from\s*|require\()(['"])@urban-toolkit\/autk-core\1/.test(code)) {
          fail(`${dir}: ${file} must reference external shared core`);
        }
      }
    }
    if (dir === 'autk-db') {
      if (!semver.valid(manifest.dependencies['@duckdb/duckdb-wasm'])) fail('autk-db: DuckDB must use an exact reviewed version');
      const require = createRequire(manifestPath);
      const duckdb = JSON.parse(readFileSync(path.resolve(path.dirname(require.resolve('@duckdb/duckdb-wasm')), '../package.json'), 'utf8'));
      if (semver.minVersion(manifest.dependencies['apache-arrow']).major !== semver.minVersion(duckdb.dependencies['apache-arrow']).major) {
        fail('autk-db: direct Arrow major must match DuckDB');
      }
    }
    const exportTargets = [...collectTargets(manifest.exports)];
    const directTargets = [manifest.main, manifest.module, manifest.types].filter(Boolean);
    const expectedTargets = [...new Set([...exportTargets, ...directTargets])]
      .map((target) => target.replace(/^\.\//, ''));

    for (const relativeTarget of expectedTargets) {
      const absoluteTarget = path.join(packageDir, relativeTarget);
      if (!existsSync(absoluteTarget)) {
        fail(`${dir}: missing export target ${relativeTarget}`);
      }
    }

    const packedFiles = new Set(listPackedFiles(packageDir));
    for (const file of packedFiles) {
      if (file.startsWith('dist/') && file.split('/').includes('test'))
        fail(`${dir}: unexpected test artifact in npm package: ${file}`);
    }

    if (![...packedFiles].some((file) => file.startsWith('dist/'))) {
      fail(`${dir}: npm pack does not include dist/ artifacts`);
    }

    for (const relativeTarget of expectedTargets) {
      if (!packedFiles.has(relativeTarget)) {
        fail(`${dir}: npm pack is missing ${relativeTarget}`);
      }
    }

    if (dir === 'autk-ui') {
      // Check external references and source maps for accidentally bundled workspace modules.
      for (const file of packedFiles) {
        if (!/^dist\/.*\.(?:[cm]?js|d\.[cm]?ts)$/.test(file)) continue;
        const artifact = path.join(packageDir, file);
        if (/['"]@urban-toolkit\/autk(?:-(?:core|map|plot|compute|db))?['"/]/.test(readFileSync(artifact, 'utf8'))) {
          fail(`autk-ui: ${file} references an Autark package`);
        }
        if (existsSync(artifact + '.map')) {
          const { sources } = JSON.parse(readFileSync(artifact + '.map', 'utf8'));
          if (sources.some(source => /(?:^|\/)autk(?:-(?:core|map|plot|compute|db))?\//.test(source))) {
            fail(`autk-ui: ${file} bundles an Autark module`);
          }
        }
      }
    }

    // Workspace aliases must not leak sibling source paths into published types.
    const declarationPatterns = [
      /\bfrom\s+['"]([^'"]+)['"]/g,
      /\bimport\s+['"]([^'"]+)['"]/g,
      /\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
      /\/\/\/\s*<reference\s+path=['"]([^'"]+)['"]/g,
    ];
    for (const packedFile of packedFiles) {
      if (!/\.d\.(?:ts|cts|mts)$/.test(packedFile)) continue;
      const declaration = readFileSync(path.join(packageDir, packedFile), 'utf8');
      const fileDir = path.dirname(path.join(packageDir, packedFile));
      for (const pattern of declarationPatterns) {
        for (const [, specifier] of declaration.matchAll(pattern)) {
          if (!specifier.startsWith('.')) continue;
          const resolved = path.resolve(fileDir, specifier);
          if (!resolved.startsWith(packageDir + path.sep)) {
            fail(`${dir}: ${packedFile} imports ${specifier}, which is outside the published package`);
          }
        }
      }
    }

    // Browser artifacts (ESM, UMD, and emitted chunks) must not leak Node built-ins.
    const nodeOnlyFiles = dir === 'autk-db'
      ? new Set(['dist/node.js', 'dist/node.cjs', 'dist/duckdb-browser-mvp.worker.js', 'dist/duckdb-browser-eh.worker.js'])
      : new Set();
    for (const packedFile of packedFiles) {
      if (!/^dist\/.*\.(?:js|cjs|mjs)$/.test(packedFile) || nodeOnlyFiles.has(packedFile)) continue;
      const bundle = readFileSync(path.join(packageDir, packedFile), 'utf8');
      for (const forbidden of ['node:path', 'node:worker_threads', 'node:module']) {
        if (bundle.includes(forbidden)) {
          fail(`${dir}: browser artifact ${packedFile} leaks ${forbidden}`);
        }
      }
      const builtinMatch = bundle.match(/(['"])(node:[a-z0-9_/-]+)\1/);
      if (builtinMatch) {
        fail(`${dir}: browser artifact ${packedFile} leaks ${builtinMatch[2]}`);
      }
    }

    if (dir === 'autk-db') {
      for (const asset of [
        'dist/duckdb-mvp.wasm',
        'dist/duckdb-browser-mvp.worker.js',
        'dist/duckdb-eh.wasm',
        'dist/duckdb-browser-eh.worker.js',
      ]) {
        if (!packedFiles.has(asset)) {
          fail(`autk-db: npm pack is missing ${asset}`);
        }
      }
    }
  }
}
