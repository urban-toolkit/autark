import { existsSync, readFileSync } from 'node:fs';
import { posix } from 'node:path';
import { select } from './catalog.mjs';
import { libraries, planChanges } from './impact.mjs';

const read = file => existsSync(file) ? readFileSync(file, 'utf8') : '';
const stem = file => posix.basename(file).split('.')[0].toLowerCase();
const isReport = path => ['AGENTS.md', 'README.md', 'test/README.md'].includes(path) ||
    /^\.doc\/(?:(?:next|archive|handoff)\/.*\.(?:md|csv)|(?:GALLERY-REVIEW|COMPUTE-EXAMPLES)\.md)$/.test(path);

function references(test, source, path) {
    const target = posix.relative(posix.dirname(test.file), path).replace(/\.tsx?$/, '');
    const relative = target.startsWith('.') ? target : './' + target;
    return [relative, relative.replace(/\/index$/, '')].some(name =>
        source.includes("'" + name + "'") || source.includes('"' + name + '"') ||
        source.includes("'" + name + ".ts'") || source.includes('"' + name + '.ts"'));
}

// Match the example and its UI additions without executing the working copy's catalog.
function galleryIds(path, catalog) {
    const ids = new Set();
    const id = /^([a-z]\d+)$/i.exec(stem(path));
    if (id) ids.add(id[1].toUpperCase());
    for (const [, key, url] of catalog.matchAll(/\bid:\s*['"]([A-Z]\d+)['"][^\n]*?\bpath:\s*['"]([^'"]+)['"]/g)) {
        if ('gallery/' + url.replace(/\.html$/, '') === path.replace(/\.(ts|html)$/, '')) ids.add(key);
    }
    for (const [, ui, base] of catalog.matchAll(/withUi\(['"](\w+)['"],\s*['"](\w+)['"]/g)) {
        if (ids.has(base)) ids.add(ui);
    }
    return [...ids];
}

export function localPlan(mode, paths, suite = select('full'), load = read) {
    const task = mode === 'task';
    const selected = new Set(), types = new Set(), notes = new Set();
    const sources = new Map();
    function source(file) {
        if (!sources.has(file)) sources.set(file, load(file));
        return sources.get(file);
    }
    const add = tests => tests.forEach(t => selected.add(t.file));
    const inputs = paths.filter(path => !isReport(path));
    const infra = suite.filter(t => t.file.startsWith('test/vitest/node/') &&
        (t.group === 'unit' || /\/(?:ci-policy|pre-push|dev-build|package-rules|release)\.test\./.test(t.file)));
    let grep;
    for (const path of inputs) {
        const [owner, folder, name] = path.split('/');
        const own = suite.filter(t => t.file.startsWith(owner + '/'));
        const edited = own.find(t => t.file === path);
        const library = libraries.includes(owner);
        if (task && (library || owner === 'gallery' || owner === 'usecases') &&
            (/\.(ts|tsx)$/.test(path) || /\/(?:package|tsconfig.*)\.json$/.test(path))) types.add(owner);
        if (edited) {
            add([edited]);
            continue;
        }
        if (path.startsWith('.doc/RELEASE-') || path === '.doc/NPM-RELEASE.md') {
            add(infra.filter(t => t.file.endsWith('/release.test.ts')));
        } else if (owner === 'gallery') {
            const ids = galleryIds(path, source('gallery/catalog.ts'));
            const matches = folder === 'src' && libraries.includes(name) ? own.filter(t => {
                const body = source(t.file);
                return references(t, body, path) || body.includes('/' + stem(path) + '.html') ||
                    body.includes("'" + stem(path) + "'") ||
                    ids.some(id => body.includes("'" + id + "'") || body.includes('"' + id + '"') ||
                        body.includes("test('" + id + ' ')) ||
                    (name === 'autk-compute' && t.file.endsWith('/compute.spec.ts')) ||
                    (name === 'autk-ui' && t.file.endsWith('/ui-examples.test.ts'));
            }) : [];
            const web = matches.filter(t => t.environment === 'playwright');
            if (!web.length) {
                notes.add('Shared or unmapped example. Checking the Gallery suite.');
                add(own);
            } else {
                add(matches);
                if (!task && inputs.length === 1 && ids.length === 1 &&
                    web.every(t => source(t.file).includes("test('" + ids[0] + ' ') ||
                        (name === 'autk-compute' && source(t.file).includes('test(example.id +'))))
                    grep = '\\b' + ids[0] + '\\b';
            }
        } else if (owner === 'usecases' || owner === 'tutorial') {
            const affected = planChanges({ paths: [path] }).tests.filter(t => t.file.startsWith(owner + '/'));
            const direct = affected.filter(t => references(t, source(t.file), path) || t.file.includes('/' + stem(path) + '.'));
            add(!task && direct.length ? direct : affected);
        } else if (library) {
            const feature = stem(path).replace(new RegExp('^' + owner.slice(5) + '-'), '');
            const direct = own.filter(t => references(t, source(t.file), path) ||
                (feature.length >= 3 && !['index', 'types', 'api'].includes(feature) &&
                    ('-' + stem(t.file) + '-').includes('-' + feature + '-')));
            if (task || !direct.length) {
                if (!direct.length) notes.add('No direct match for ' + path + '. Checking ' + owner + '.');
                add(own.filter(t => t.group !== 'large' || folder === 'test'));
            }
            add(direct);
            if (task && folder === 'src') {
                const symbols = [...(path.endsWith('.ts') ? source(path) : '').matchAll(/\bexport\s+(?:declare\s+|async\s+)?(?:class|function|const|type|interface|enum)\s+(\w+)/g)]
                    .map(match => match[1]);
                add(suite.filter(t => {
                    if (t.file.startsWith(owner + '/')) return false;
                    const body = source(t.file);
                    if (!body.includes('@urban-toolkit/' + owner) && !body.includes('/' + owner + '/test/')) return false;
                    return t.file.startsWith('test/vitest/') || feature === 'index' ||
                        symbols.some(symbol => body.includes(symbol));
                }));
            }
        } else {
            if (owner === 'test' || owner === '.github' || ['Makefile', 'package.json', 'package-lock.json'].includes(path))
                notes.add('Checking test infrastructure. Use test:plan for broader impact.');
            else notes.add('Unknown owner for ' + path + '. Review coverage with test:plan.');
            add(infra.filter(t => task || t.group === 'unit' || references(t, source(t.file), path)));
        }
    }
    const tests = suite.filter(t => selected.has(t.file));
    const needed = new Set(types);
    for (const { file, group } of tests) {
        const owner = file.split('/')[0];
        // Internal units can import their own source directly. Other workspaces still use builds.
        const internal = !task && group === 'unit' && libraries.includes(owner) && owner !== 'autk' &&
            source(file).includes('/src/') && !source(file).includes('/dist/') &&
            !source(file).includes('/fixtures/') && !source(file).includes('@urban-toolkit/' + owner);
        if (internal) {
            if (owner !== 'autk-core' && owner !== 'autk-ui') needed.add('autk-core');
        } else if (owner !== 'test') needed.add(owner);
        if (!infra.some(t => t.file === file)) {
            for (const [, lib] of source(file).matchAll(/@urban-toolkit\/(autk(?:-[a-z]+)?)\b/g)) needed.add(lib);
        }
    }
    if ([...needed].some(owner => ['gallery', 'tutorial', 'usecases', 'autk'].includes(owner)))
        libraries.forEach(lib => needed.add(lib));
    if ([...needed].some(lib => libraries.includes(lib) && lib !== 'autk-ui')) needed.add('autk-core');
    return { tests, grep, build: libraries.filter(lib => needed.has(lib)), types: [...types], notes: [...notes] };
}
