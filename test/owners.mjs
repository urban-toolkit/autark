import { globSync, readFileSync } from 'node:fs';
import { join, posix } from 'node:path';
import { root } from './catalog.mjs';

export const libraries = ['autk-core', 'autk-db', 'autk-map', 'autk-compute', 'autk-plot', 'autk-ui', 'autk'];
export const apps = ['chronicles', 'niteroi', 'provenance', 'pulse', 'shadows', 'taxivis', 'urbane'];

// Include indirect participants such as the UI controls mounted by autk/map-ui.
const vectors = ['autk-core', 'autk-db', 'autk-compute', 'autk-map'];
export const integrations = new Map([
    ['autk/test/vitest/node/integration/exports.test.ts', libraries],
    ['autk/test/vitest/browser/dom/map-ui.browser.ts', ['autk', 'autk-map', 'autk-ui']],
    ['test/vitest/node/integration/feature-identity-types.test.ts', [...vectors, 'autk-plot']],
    ['test/vitest/node/integration/render-layer-parity.test.ts', ['autk-core', 'autk-compute', 'autk-map']],
    ['test/vitest/node/integration/vector-loading.test.ts', vectors],
    ['test/vitest/browser/integration/db-compute-views.webgpu.ts', [...vectors, 'autk-plot']],
    ['test/vitest/browser/integration/map-controls.webgpu.ts', ['autk', 'autk-core', 'autk-map', 'autk-ui']],
    ['test/vitest/browser/integration/map-plot.webgpu.ts', ['autk-core', 'autk-map', 'autk-plot']],
    ['test/vitest/browser/integration/plot-ui.browser.ts', ['autk-core', 'autk-plot', 'autk-ui']],
]);

// Most tests identify their application by directory, file name or a source import.
// These contracts also exercise pages through dynamic URLs or isolated fixtures.
const scenarios = new Map([
    ['autark-usecases.browser.ts', ['niteroi']],
    ['urban-pulse-loading.browser.ts', ['pulse', 'shadows', 'urbane']],
    ['chicago-pbf.test.ts', ['shadows']],
    ['public-assets.test.ts', []],
    ['bundle.test.ts', []],
]);

export function applicationTests(file) {
    const explicit = scenarios.get(posix.basename(file));
    if (explicit) return explicit;
    const source = readFileSync(join(root, file), 'utf8');
    return apps.filter(app => file.includes('/' + app + '/') || posix.basename(file).includes(app) ||
        source.includes('src/' + app + '/'));
}

// Follow relative imports through shared helpers, including CSS and raw HTML.
function sharedConsumers(path) {
    const inputs = globSync('usecases/src/**/*.{ts,js,html,css,wgsl}', { cwd: root });
    const parents = new Map();
    for (const input of inputs) {
        const file = input.replaceAll('\\', '/');
        const source = readFileSync(join(root, file), 'utf8');
        for (const [, relative] of source.matchAll(/["'](\.\.?\/[^"'?\s]+)(?:\?[^"']*)?["']/g)) {
            const dependency = posix.join(posix.dirname(file), relative).replace(/\.ts$/, '');
            if (!parents.has(dependency)) parents.set(dependency, new Set());
            parents.get(dependency).add(file);
        }
    }
    const pending = new Set([path]);
    const consumers = new Set();
    for (const file of pending) {
        for (const parent of parents.get(file.replace(/\.ts$/, '')) ?? []) {
            const app = parent.split('/')[2];
            if (apps.includes(app)) consumers.add(app);
            else pending.add(parent);
        }
    }
    return [...consumers];
}

// An unmapped shared input widens only to the usecases workspace.
export function applicationInputs(path) {
    const [, folder, name = '', item = ''] = path.split('/');
    if (folder === 'src' && apps.includes(name)) return [name];
    if (folder === 'src' && name === 'shared') return sharedConsumers(path);
    if (folder === 'public' && name === 'data') {
        if (apps.includes(item)) return [item];
        if (item.startsWith('niteroi')) return ['niteroi'];
        if (item.startsWith('shadows')) return ['shadows'];
        if (item === 'noise_manhattan_clean.csv') return ['urbane', 'provenance'];
        if (item === 'mnt_neighs_proj_landuse.geojson') return ['provenance'];
        if (item === 'mnt-administrative-geocode-coastlines.osm.pbf') return ['urbane', 'shadows'];
        if (item === 'mnt_neighs.geojson' || item.endsWith('_manhattan_clean.csv')) return ['urbane'];
    }
    if (folder === 'test' && name === 'fixtures') {
        if (apps.includes(item)) return [item];
        if (item === 'identity-updates.ts') return ['chronicles', 'pulse'];
        if (item === 'city.ts' || item === 'local-data.ts') return ['niteroi', 'shadows'];
        if (item === 'manhattan-administrative.geojson') return ['urbane'];
        if (['sql.ts', 'compare-queries.ts'].includes(item)) return ['chronicles', 'taxivis'];
    }
    if (folder === 'test') return apps.filter(app => path.includes('/' + app + '/'));
    if (folder === 'scripts') {
        if (name.startsWith('lab-templates')) return ['provenance'];
        if (name.includes('manhattan')) return ['urbane', 'shadows'];
        return apps.filter(app => name.includes(app));
    }
    return [];
}
