import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

const hook = resolve(execFileSync('git', ['rev-parse', '--git-path', 'hooks/pre-push'], { encoding: 'utf8' }).trim());
const directory = resolve(execFileSync('git', ['rev-parse', '--git-common-dir'], { encoding: 'utf8' }).trim(), 'hooks');
if (dirname(hook) !== directory) throw new Error('Custom Git hooks directory. Integrate test/check/pre-push into ' + hook);
const source = readFileSync(new URL('./pre-push', import.meta.url), 'utf8');
mkdirSync(directory, { recursive: true });
if (!existsSync(hook)) writeFileSync(hook, source, { flag: 'wx', mode: 0o755 });
else if (readFileSync(hook, 'utf8') !== source) throw new Error('Preserving existing hook at ' + hook);
chmodSync(hook, 0o755);
console.log('Autark pre-push hook installed at ' + hook);
