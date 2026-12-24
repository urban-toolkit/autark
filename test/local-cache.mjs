import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, globSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { changes } from './impact.mjs';
import { libraries } from './owners.mjs';

const hash = value => createHash('sha256').update(value).digest('hex');
const key = value => hash(JSON.stringify(value));
const digest = path => existsSync(path) ? hash(readFileSync(path)) : null;
const contents = paths => Object.fromEntries(paths.sort().map(path => [path, digest(path)]));
const files = patterns => globSync(patterns, { withFileTypes: true })
    .filter(entry => entry.isFile() && !entry.name.startsWith('._'))
    .map(entry => join(entry.parentPath, entry.name));

function read(path) {
    try {
        return JSON.parse(readFileSync(path, 'utf8'));
    } catch {
        return null;
    }
}

function save(path, data) {
    mkdirSync(dirname(path), { recursive: true });
    const temporary = path + '.' + process.pid + '.tmp';
    writeFileSync(temporary, JSON.stringify(data));
    renameSync(temporary, path);
}

function environment() {
    const variables = Object.entries(process.env).filter(([name]) =>
        /^(AUTK_|VITE_|PLAYWRIGHT_|CHROME_BIN$|NODE_|CI$|TZ$|LANG$|npm_config_user_agent$)/.test(name)).sort();
    return key([process.version, process.platform, process.arch, variables,
        contents(['package-lock.json', 'node_modules/.package-lock.json', '.npmrc', '.env', '.env.local'])]);
}

export function snapshot(base) {
    const diff = changes({ base });
    if (diff.fallback) throw new Error('Cannot compare local changes. Check the Git base before running local tests.');
    const inputs = contents(diff.paths);
    const config = contents(files(['test/*.mjs', 'test/playwright.config.ts', 'vitest*.mjs', '.github/scripts/*.mjs',
        '*/playwright.config.ts', '*/tsconfig*.json', '*/vite.config.*', '*/package.json', 'package.json']));
    return { base: diff.from, context: key([environment(), config]), inputs };
}

// Keep the last successful comparison intact until the runner has checked every report.
// A pending list also covers a failed or interrupted forced rerun of an unchanged tree.
export function checkpoint(path, current, fresh = false) {
    const saved = read(path);
    const previous = saved?.base === current.base ? saved : null;
    const before = previous?.inputs ?? {};
    const paths = new Set(previous?.pending ?? []);
    const artifacts = previous?.artifacts ?? {};
    const invalid = previous?.context !== current.context ||
        Object.entries(artifacts).some(([lib, output]) => outputs(lib) !== output);
    for (const file of new Set([...Object.keys(before), ...Object.keys(current.inputs)])) {
        if (fresh || invalid || before[file] !== current.inputs[file]) paths.add(file);
    }
    return {
        paths: [...paths].sort(),
        begin() {
            save(path, { ...current, inputs: before, pending: [...paths], artifacts });
        },
        pass(after, verified = {}) {
            if (key(current) !== key(after)) throw new Error('Inputs changed during verification. Rerun the local check.');
            save(path, { ...current, artifacts: { ...(invalid ? {} : artifacts), ...verified } });
        },
    };
}

function buildInputs(lib, shared, dependencies) {
    const sources = files([lib + '/src/**/*', lib + '/*.{ts,mts,js,mjs,json,css}', lib + '/public/**/*']);
    return key([shared, contents(sources), dependencies]);
}

function outputs(lib) {
    const artifacts = files(lib + '/dist/**/*');
    return artifacts.length ? key(contents(artifacts)) : null;
}

function buildPackage(lib) {
    execFileSync('npm', ['run', 'build', '-w', lib], { stdio: 'inherit' });
}

export function localBuilds(required, fresh = false, build = buildPackage) {
    const shared = key([environment(), contents(files(['.github/scripts/*.mjs', 'tsconfig*.json', 'package.json']))]);
    const built = {};
    for (const lib of required) {
        const dependencies = lib === 'autk' ? libraries.filter(owner => owner !== 'autk') :
            ['autk-ui', 'autk-core'].includes(lib) ? [] : ['autk-core'];
        const inputs = () => buildInputs(lib, shared, dependencies.map(name => built[name]));
        const input = inputs();
        const path = '.cache/tests/builds/' + lib + '.json';
        const saved = read(path);
        let output = outputs(lib);
        if (fresh || !output || saved?.input !== input || saved.output !== output) {
            build(lib);
            output = outputs(lib);
            if (!output || inputs() !== input) throw new Error('Missing output or changed build inputs for ' + lib);
            save(path, { input, output });
        } else console.log('Reusing build for ' + lib);
        built[lib] = { input, output };
    }
    return () => {
        const verified = {};
        for (const lib of required) {
            if (outputs(lib) !== built[lib].output) throw new Error('Build changed during verification for ' + lib);
            verified[lib] = built[lib].output;
        }
        return verified;
    };
}
