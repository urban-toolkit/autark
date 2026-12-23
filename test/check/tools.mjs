import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync } from 'node:fs';
import { delimiter, dirname, join } from 'node:path';

export const minimum = '22.14.0';
export const pnpm = '12.4.2';

function output(command, args, env) {
    return execFileSync(command, args, { env, encoding: 'utf8' }).trim();
}

// Keep the developer's PATH and global installations unchanged. Use the
// official archive when the active Node differs from the CI toolchain.
function nodeBin(version, tools) {
    if (process.versions.node === version) return dirname(process.execPath);
    if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error('Expected an exact Node version');
    const name = 'node-v' + version + '-' + process.platform + '-' + process.arch;
    const bin = join(tools, name, 'bin');
    if (!existsSync(join(bin, 'node'))) {
        const temp = mkdtempSync(join(tools, 'node-'));
        try {
            const file = name + '.tar.gz';
            const url = 'https://nodejs.org/dist/v' + version + '/';
            console.log('Installing local Node ' + version);
            const sums = output('curl', ['-fsSL', '--retry', '2', url + 'SHASUMS256.txt']);
            const expected = sums.split('\n').find(line => line.endsWith('  ' + file))?.split(' ')[0];
            if (!expected) throw new Error('No official checksum for ' + file);
            const archive = join(temp, file);
            execFileSync('curl', ['-fsSL', '--retry', '2', '-o', archive, url + file]);
            if (createHash('sha256').update(readFileSync(archive)).digest('hex') !== expected)
                throw new Error('Invalid Node archive checksum');
            execFileSync('tar', ['-xzf', archive, '-C', temp]);
            renameSync(join(temp, name), join(tools, name));
        } finally {
            rmSync(temp, { recursive: true, force: true });
        }
    }
    return bin;
}

export function toolchain(tools, consumer = false) {
    mkdirSync(tools, { recursive: true });
    const node = consumer ? minimum : readFileSync('.nvmrc', 'utf8').trim();
    const bin = nodeBin(node, tools);
    const env = { ...process.env, PATH: bin + delimiter + process.env.PATH };
    if (output('node', ['-v'], env) !== 'v' + node) throw new Error('Expected Node ' + node);
    if (!consumer) {
        const version = JSON.parse(readFileSync('package.json', 'utf8')).engines.npm.replace(/^>=/, '');
        if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error('Expected a pinned npm minimum');
        if (output('npm', ['-v'], env) !== version) {
            const prefix = join(tools, 'npm-' + version);
            const binaries = join(prefix, 'node_modules', '.bin');
            if (!existsSync(join(binaries, 'npm'))) {
                execFileSync('npm', ['install', '--prefix', prefix, '--no-audit', '--no-fund', '--ignore-scripts',
                    'npm@' + version], { env, stdio: 'inherit' });
            }
            env.PATH = binaries + delimiter + env.PATH;
            if (output('npm', ['-v'], env) !== version) throw new Error('Expected npm ' + version);
        }
    }
    console.log('Using Node ' + node + ' and npm ' + output('npm', ['-v'], env));
    return env;
}
