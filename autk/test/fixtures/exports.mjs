// Run in native Node so import and require share a module cache. The release
// checks also copy this file into an isolated installation of the tarballs.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const root = '@urban-toolkit/autk';
const esm = await import(root);
const cjs = require(root);
const modules = ['compute', 'core', 'db', 'map', 'plot', 'ui'];
assert.deepEqual(Object.keys(esm).sort(), modules);
assert.deepEqual(Object.keys(cjs).sort(), modules);

function checkExports(expected, actual, entry) {
  const keys = Object.keys(expected).sort();
  assert.ok(keys.length, entry);
  assert.deepEqual(Object.keys(actual).sort(), keys, entry);
  for (const key of keys) assert.equal(actual[key], expected[key], entry + '.' + key);
}

for (const name of modules) {
  const standalone = root + '-' + name;
  const subpath = root + '/' + name;
  const direct = await import(standalone);
  checkExports(direct, esm[name], 'import root.' + name);
  checkExports(direct, cjs[name], 'require root.' + name);
  checkExports(direct, await import(subpath), 'import ' + subpath);
  checkExports(direct, require(subpath), 'require ' + subpath);
  checkExports(direct, require(standalone), 'require ' + standalone);
}

const adapters = await import('@urban-toolkit/autk/map-ui');
assert.deepEqual(Object.keys(adapters).sort(), ['layerPanel', 'legendPanel', 'selectionToolbar']);
for (const adapter of Object.values(adapters)) assert.equal(typeof adapter, 'function');
checkExports(adapters, require('@urban-toolkit/autk/map-ui'), 'require map-ui');
