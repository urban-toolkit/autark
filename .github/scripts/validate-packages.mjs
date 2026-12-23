import { execFileSync } from 'node:child_process';
import { validatePackages } from './package-checks.mjs';

validatePackages(process.cwd(), (cwd) => {
  const json = execFileSync('npm', ['pack', '--json', '--dry-run'], { cwd, encoding: 'utf8' });
  const [result] = Object.values(JSON.parse(json));
  return result.files.map(file => file.path);
});

console.log('Package validation passed.');
