import { execFileSync, spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';

const directory = process.cwd();
const require = createRequire(resolve(directory, 'package.json'));
const manifest = JSON.parse(readFileSync(resolve(directory, 'package.json'), 'utf8'));
const vite = resolve(dirname(require.resolve('vite/package.json')), 'bin/vite.js');
const watch = process.argv.includes('--watch');
// Tests that import the package by name need its generated declarations.
// Build from sources first. The repository typecheck covers tests after build.
const project = existsSync('tsconfig.build.json') ? 'tsconfig.build.json' : 'tsconfig.json';
execFileSync(process.execPath, [require.resolve('typescript/bin/tsc'), '-p', project], { stdio: 'inherit' });
const targets = manifest.name === '@urban-toolkit/autk-db'
  ? [['browser', 'es'], ['browser', 'umd'], ['node', 'es']]
  : [['browser', 'es'], ['browser', 'umd']];
for (const [index, [target, format]] of targets.entries()) {
  const env = { ...process.env, AUTK_DB_TARGET: target, AUTK_BUILD_FORMAT: format, AUTK_BUILD_FIRST: index === 0 ? '1' : '0' };
  const args = [vite, 'build', ...(watch ? ['--watch'] : [])];
  if (watch) {
    const child = spawn(process.execPath, args, { env, stdio: 'inherit' });
    child.on('exit', code => { if (code) process.exitCode = code; });
  } else {
    execFileSync(process.execPath, args, { env, stdio: 'inherit' });
  }
}
