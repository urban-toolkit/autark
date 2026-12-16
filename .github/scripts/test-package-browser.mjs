import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { basename, extname, resolve } from 'node:path';
import { build } from 'vite';
import { browserGlobals } from './package-formats.mjs';
import { withPackageTestChrome } from './package-test-chrome.mjs';

/** Exercise packed ESM and classic-script artifacts in a real browser, including workers, WASM and WebGPU. */
export async function testBrowserPackages(root, consumer, manifest) {
  const entry = resolve(consumer, 'browser-check.js');
  const imports = manifest.packages.map(pkg => `import * as ${browserGlobals[pkg.name]} from '${pkg.name}';`).join('\n');
  writeFileSync(entry, `${imports}\nimport { checkPackages } from ${JSON.stringify(resolve(root, '.github/scripts/package-browser-check.js'))};
    window.runPackageChecks = () => checkPackages({ core: autkCore, map: autkMap, db: autkDb, plot: autkPlot, compute: autkCompute, ui: autkUi, umbrella: autk });`);
  await build({ root: consumer, configFile: false, logLevel: 'error', build: { outDir: resolve(consumer, 'esm'),
    rolldownOptions: { input: entry, output: { entryFileNames: 'check.js', strictExecutionOrder: true,
      codeSplitting: { groups: [{ name: 'vendor', test: /[\\/]node_modules[\\/]/, maxSize: 350_000 }] } } } } });
  const server = createServer((request, response) => {
    const url = new URL(request.url, 'http://localhost');
    if (url.pathname === '/page') {
      response.setHeader('Content-Type', 'text/html');
      if (url.searchParams.get('format') === 'es') response.end('<script type="module" src="/esm/check.js"></script>');
      else {
        const only = url.searchParams.get('only');
        const packages = manifest.packages.filter(pkg => pkg.name === '@urban-toolkit/autk-core' || !only || pkg.name === only);
        response.end(packages.map(pkg => `<script src="/node_modules/${pkg.name}/dist/${pkg.dir}.umd.cjs"></script>`).join('\n'));
      }
      return;
    }
    let file = url.pathname === '/checks.js' ? resolve(root, '.github/scripts/package-browser-check.js')
      : resolve(consumer, `.${decodeURIComponent(url.pathname)}`);
    // A self-hosted application must deploy DuckDB sidecars next to its built entry/chunks.
    if (url.pathname.startsWith('/esm/') && basename(file).startsWith('duckdb-')) {
      file = resolve(consumer, 'node_modules/@urban-toolkit/autk-db/dist', basename(file));
    }
    if ((!file.startsWith(consumer + '/') && url.pathname !== '/checks.js') || !existsSync(file) || !statSync(file).isFile()) {
      response.writeHead(404); response.end(); return;
    }
    response.setHeader('Content-Type', extname(file) === '.wasm' ? 'application/wasm' : 'text/javascript');
    response.end(readFileSync(file));
  });
  await new Promise(resolveListen => server.listen(0, '127.0.0.1', resolveListen));
  try {
    await withPackageTestChrome(async ({ send, openPage, browserErrors }) => {
      for (const only of [...manifest.packages.filter(pkg => pkg.name !== '@urban-toolkit/autk').map(pkg => pkg.name), null, 'es']) {
        const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
        const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
        await send('Runtime.enable', {}, sessionId);
        const query = only === 'es' ? 'format=es' : only ? `only=${encodeURIComponent(only)}` : '';
        await openPage(`http://127.0.0.1:${server.address().port}/page?${query}`, sessionId);
        const selected = Object.entries(browserGlobals).filter(([name]) => !only || name === '@urban-toolkit/autk-core' || name === only);
        const objects = selected.map(([name, global]) => `${JSON.stringify(name === '@urban-toolkit/autk' ? 'umbrella' : name.split('-').at(-1))}: window.${global}`).join(', ');
        const guards = selected.map(([, global]) => `if (!window.${global}) throw new Error('Missing UMD global ${global}');`).join('\n');
        const result = await send('Runtime.evaluate', { expression: only === 'es' ? 'window.runPackageChecks()'
          : `(() => { ${guards} return import('/checks.js').then(module => module.checkPackages({${objects}})); })()`, awaitPromise: true, returnByValue: true }, sessionId);
        await send('Target.closeTarget', { targetId });
        if (result.exceptionDetails) throw new Error(`${only ?? 'all UMD'}: ${result.exceptionDetails.exception?.description ?? JSON.stringify(result.exceptionDetails)}\n${browserErrors.join('\n')}`);
        console.log(`Browser ${only ?? 'all UMD'}: ${result.result.value.join(', ')}`);
      }
    }, ['--enable-unsafe-webgpu']);
  } finally {
    await new Promise(resolveClose => server.close(resolveClose));
  }
}
