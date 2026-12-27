import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { build } from 'vite';
import { testPackageIsolation } from './test-package-isolation.mjs';
import { testBrowserPackages } from './test-package-browser.mjs';
import { testPackageViteBrowser } from './test-package-vite-browser.mjs';

const root = process.cwd();
const artifacts = resolve(process.argv.slice(2).find(arg => !arg.startsWith('--')) ?? '.cache/npm-release');
const manifest = JSON.parse(readFileSync(resolve(artifacts, 'manifest.json'), 'utf8'));
const consumer = mkdtempSync(resolve(tmpdir(), 'autark-consumer-'));
try {
    writeFileSync(resolve(consumer, 'package.json'), JSON.stringify({ private: true, type: 'module' }));
    // Install all tarballs together: internal dependencies resolve to these packages, not registry versions.
    execFileSync('npm', ['install', '--ignore-scripts', '--no-audit', '--no-fund',
        ...manifest.packages.map(pkg => resolve(artifacts, pkg.filename))], { cwd: consumer, stdio: 'inherit' });
    for (const pkg of manifest.packages) {
        const installed = resolve(consumer, 'node_modules', pkg.name);
        if (!realpathSync(installed).startsWith(realpathSync(consumer) + '/')) {
            throw new Error(`${pkg.name}: consumer install unexpectedly links outside the fixture`);
        }
        const actual = JSON.parse(readFileSync(resolve(installed, 'package.json'), 'utf8'));
        if (actual.version !== pkg.version) throw new Error(`${pkg.name}: installed wrong version`);
    }
    const specifiers = [...manifest.packages.map(pkg => pkg.name), '@urban-toolkit/autk-ui/dom',
        ...['core', 'map', 'db', 'compute', 'plot', 'ui', 'map-ui'].map(name => `@urban-toolkit/autk/${name}`)];
    const imports = specifiers.map((name, i) => `import * as pkg${i} from '${name}';`).join('\n');
    writeFileSync(resolve(consumer, 'index.ts'), `${imports}\nconsole.log(${specifiers.map((_, i) => `pkg${i}`).join(', ')});\n
        export function configureRenderSizes(map: import('@urban-toolkit/autk-map').AutkMap) {
            const debug: import('@urban-toolkit/autk-map').TerrainDebugOptions = { showMesh: true };
            map.updateTerrainDebug(debug);
            map.updateRenderInfo('lines', { renderInfo: { polylinesWidth: 12 } });
            map.updateRenderInfo('points', { renderInfo: { pointSize: 120 } });
        }
        const centerlines: import('@urban-toolkit/autk-core').PolylineData =
            pkg${specifiers.indexOf('@urban-toolkit/autk-core')}.PolylineBuilder.build({ type: 'FeatureCollection', features: [] }, [0, 0]);
        console.log(centerlines);
    `);
    writeFileSync(resolve(consumer, 'types.ts'), `
        import { ColorMapDomainStrategy } from '@urban-toolkit/autk-core';
        import type { AutkId, ColorScale, SamplingDomain } from '@urban-toolkit/autk-core';
        import type { ColorScale as UmbrellaColorScale, SamplingDomain as UmbrellaSamplingDomain } from '@urban-toolkit/autk/core';
        import { AutkDb, isVectorFeatureCollection } from '@urban-toolkit/autk-db';
        import type { AutkDbInitOptions, CategoricalRgbPalette } from '@urban-toolkit/autk-db';
        import { AutkDb as UmbrellaDb } from '@urban-toolkit/autk/db';
        import type { CategoricalRgbPalette as UmbrellaPalette } from '@urban-toolkit/autk/db';
        import type { RenderViewSampling, RenderAggregation, ViewOrigin, CameraSample, GpuPipeline } from '@urban-toolkit/autk-compute';
        import type { RenderViewSampling as UmbrellaSampling, RenderAggregation as UmbrellaAggregation } from '@urban-toolkit/autk/compute';
        import type { AutkMap, MapClickEventData, TileSelection, TileStoreStats, TileLayer, TileLayerOptions, TileSelectionOptions, TerrainImageryDetail } from '@urban-toolkit/autk-map';
        import type { TileStoreStats as UmbrellaTileStoreStats, TileSelection as UmbrellaTileSelection, TileLayerOptions as UmbrellaTileLayerOptions } from '@urban-toolkit/autk/map';
        import type { AutkPlot, AxisTickOptions, Interval, OnAxis, ReduceBucketsOptions, ScaleChannel, ResolvePlotDomain } from '@urban-toolkit/autk-plot';
        import type { AxisTickOptions as UmbrellaAxisTickOptions, ResolvePlotDomain as UmbrellaResolvePlotDomain } from '@urban-toolkit/autk/plot';
        import type { Choices, Codec, Current, UrlBrowser } from '@urban-toolkit/autk-ui';
        import type { Choices as UmbrellaChoices, UrlBrowser as UmbrellaUrlBrowser } from '@urban-toolkit/autk/ui';
        import type { ButtonOptions } from '@urban-toolkit/autk-ui/dom';
        const db: AutkDb = new UmbrellaDb();
        const strategy: ColorMapDomainStrategy = ColorMapDomainStrategy.USER;
        // @ts-expect-error A broken re-export can silently turn the enum into any.
        const untyped: symbol = ColorMapDomainStrategy;
        export type PublicExportsCheck = [
            ColorScale, UmbrellaColorScale, SamplingDomain, UmbrellaSamplingDomain,
            AutkDbInitOptions, CategoricalRgbPalette, UmbrellaPalette,
            RenderViewSampling, UmbrellaSampling, RenderAggregation, UmbrellaAggregation, ViewOrigin, CameraSample, GpuPipeline,
            TileStoreStats, UmbrellaTileStoreStats, TileLayer, TileLayerOptions, UmbrellaTileLayerOptions, TileSelectionOptions, TerrainImageryDetail,
            AxisTickOptions, UmbrellaAxisTickOptions, Interval, OnAxis<number>, ReduceBucketsOptions, ScaleChannel, ResolvePlotDomain, UmbrellaResolvePlotDomain,
            Choices<{ a: Codec<string> }>, UmbrellaChoices<{ a: Codec<string> }>, Current, UrlBrowser, UmbrellaUrlBrowser, ButtonOptions<'a', { a: string }>,
        ];
        export function checkFeatureIdentity(map: AutkMap, plot: AutkPlot, event: MapClickEventData) {
            if (event.kind === 'tile') {
                const tiles: TileSelection = event.selection;
                const shared: UmbrellaTileSelection = tiles;
                map.setSelection(event.layerId, shared);
                if (event.hit) map.setHover(event.layerId, [event.hit]);
                // @ts-expect-error A tile selection cannot identify vector features in Plot.
                plot.setSelection(tiles);
                return;
            }
            const ids: AutkId[] = event.selection;
            plot.setSelection(ids);
            map.setSelection(event.layerId, plot.selection);
            // @ts-expect-error An array offset is not a session identity.
            plot.setSelection([0]);
            plot.provenance.direct(ids);
            // @ts-expect-error Map selection also requires branded session IDs.
            map.setSelection(event.layerId, [0]);
            // @ts-expect-error Provenance queries require the same IDs as selection.
            plot.provenance.direct([0]);
        }
        export async function checkLayerGeometryNullability(instance: AutkDb) {
            const layer = await instance.getLayer('any_layer');
            // @ts-expect-error Compact rasters have null geometry and must be narrowed before reading .type.
            const unsafeType = layer.features[0]?.geometry.type;
            void unsafeType;
            if (isVectorFeatureCollection(layer)) {
                const safeType: string | undefined = layer.features[0]?.geometry.type;
                return safeType;
            }
            return undefined;
        }
    `);
    writeFileSync(resolve(consumer, 'commonjs.cts'), specifiers.map((name, i) => `import pkg${i} = require('${name}'); export { pkg${i} };`).join('\n'));
    for (const [module, moduleResolution] of [['ESNext', 'Bundler'], ['Node16', 'Node16'], ['NodeNext', 'NodeNext']]) {
        console.log(`Checking isolated package types with ${moduleResolution} resolution.`);
        writeFileSync(resolve(consumer, 'tsconfig.json'), JSON.stringify({
            compilerOptions: { target: 'ES2022', module, moduleResolution, strict: true,
                noEmit: true, skipLibCheck: false, types: [], ignoreDeprecations: '6.0' },
            include: ['index.ts', 'types.ts', ...(moduleResolution === 'Bundler' ? [] : ['commonjs.cts'])],
        }));
        execFileSync(process.execPath, [resolve(root, 'node_modules/typescript/bin/tsc'), '-p', resolve(consumer, 'tsconfig.json')], {
            cwd: consumer, stdio: 'inherit',
        });
    }
    writeFileSync(resolve(consumer, 'node.mjs'), `
        import { strict as assert } from 'node:assert';
        import { createRequire } from 'node:module';
        const require = createRequire(import.meta.url);
        // The shared export fixture covers the standalone modules and umbrella subpaths.
        for (const name of ['@urban-toolkit/autk', '@urban-toolkit/autk-ui/dom']) {
            const imported = await import(name);
            const required = require(name);
            for (const key of Object.keys(imported)) assert.equal(imported[key], required[key], name + ': ' + key);
        }
        import { ColorMap } from '@urban-toolkit/autk-core';
        import { AutkDb } from '@urban-toolkit/autk-db';
        import { ComputeGpgpu } from '@urban-toolkit/autk-compute';
        import * as core from '@urban-toolkit/autk/core';
        assert.equal(typeof ColorMap, 'function');
        assert.equal(typeof AutkDb, 'function');
        assert.equal(typeof ComputeGpgpu, 'function');
        const firstId = core.allocateFeatureId();
        const secondId = require('@urban-toolkit/autk-core').allocateFeatureId();
        assert.equal(secondId, firstId + 1);
        core.registerCrs('AUTARK:CONSUMER', '+proj=utm +zone=18 +datum=WGS84 +units=m +no_defs');
        assert.equal(require('@urban-toolkit/autk-core').isSupportedCrs('AUTARK:CONSUMER'), true);
        assert(core.reprojectPosition([-74, 40.7], 'EPSG:4326', 'AUTARK:CONSUMER').every(Number.isFinite));
        const instance = new AutkDb();
        try {
            await instance.init();
            await instance.setWorkspace('consumer', { crs: '+proj=utm +zone=18 +datum=WGS84 +units=m +no_defs', precisionGrid: 0.01 });
            await instance.loadGeojson({ outputTableName: 'points', sourceCrs: 'EPSG:4326', layerType: 'points',
                geojsonObject: { type: 'FeatureCollection', features: [{ type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: [-74, 40.7] } }] } });
            const output = await instance.getLayer('points');
            const expected = core.reprojectPosition([-74, 40.7], 'EPSG:4326', 'AUTARK:CONSUMER');
            assert(output.features[0].geometry.coordinates.every((value, i) => Math.abs(value - expected[i]) < 0.1));
        } finally {
            await instance.destroy();
        }
    `);
    const testNode = process.env.AUTK_TEST_NODE ?? process.execPath;
    const exportsFixture = resolve(consumer, 'umbrella-exports.mjs');
    copyFileSync(resolve(root, 'autk/test/fixtures/exports.mjs'), exportsFixture);
    execFileSync(testNode, [exportsFixture], { cwd: consumer, stdio: 'inherit' });
    const identityFixture = resolve(consumer, 'feature-identity-consumer.mjs');
    copyFileSync(resolve(root, '.github/scripts/feature-identity-consumer.mjs'), identityFixture);
    execFileSync(testNode, ['--expose-gc', identityFixture], { cwd: consumer, stdio: 'inherit' });
    execFileSync(testNode, [resolve(consumer, 'node.mjs')], { cwd: consumer, stdio: 'inherit' });
    // Verify AutkDb starts and shuts down cleanly under `node --input-type=module` without shimming `self`.
    execFileSync(testNode, ['--input-type=module', '-e', `
        import { AutkDb } from '@urban-toolkit/autk-db';
        const instance = new AutkDb();
        try {
            await instance.init();
            await instance.rawQuery({ query: 'SELECT 1 AS ok', output: { type: 'RETURN_OBJECT' } });
        } finally {
            await instance.destroy();
        }
    `], { cwd: consumer, stdio: 'inherit' });
    const bundle = await build({ root: consumer, configFile: false,
        build: {
            outDir: resolve(consumer, 'dist'),
            emptyOutDir: true,
            rolldownOptions: {
                input: resolve(consumer, 'index.ts'),
                output: {
                    strictExecutionOrder: true,
                    codeSplitting: {
                        groups: [{ name: 'dependencies', test: /[\\/]node_modules[\\/]/,
                            maxSize: 350_000, entriesAware: true }],
                    },
                },
            },
        },
    });
    for (const output of Array.isArray(bundle) ? bundle : [bundle]) {
        for (const chunk of output.output) {
            if (chunk.type === 'chunk' && Buffer.byteLength(chunk.code) > 500_000) {
                throw new Error(`${chunk.fileName}: browser chunk exceeds Vite's default 500 kB limit`);
            }
        }
    }
    if (process.argv.includes('--vite-browser')) await testPackageViteBrowser(consumer);
    if (process.argv.includes('--browser')) await testBrowserPackages(root, consumer, manifest);
    console.log('Isolated ESM/CommonJS types, shared runtime, DB startup, and browser bundle passed.');
} finally {
    rmSync(consumer, { recursive: true, force: true });
}
testPackageIsolation(root, artifacts, manifest, process.argv.includes('--pnpm') ? 'pnpm' : 'npm');
