import { spawn } from 'node:child_process';
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { basename, extname, resolve } from 'node:path';
import { build } from 'vite';
import { browserGlobals } from './package-formats.mjs';

/** Exercise packed ESM and classic-script artifacts in a real browser, including workers, WASM and WebGPU. */
export async function testBrowserPackages(root, consumer, manifest) {
  const chrome = process.env.CHROME_BIN ?? (process.platform === 'darwin'
    ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' : '/usr/bin/google-chrome');
  if (!existsSync(chrome)) throw new Error('Chrome not found; set CHROME_BIN to run browser package tests.');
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
  await mkdir(resolve(root, '.cache'), { recursive: true });
  const profile = await mkdtemp(resolve(root, '.cache/package-browser-'));
  let browser;
  let socket;
  try {
    browser = spawn(chrome, ['--headless=new', '--enable-unsafe-webgpu', '--no-first-run', '--no-default-browser-check',
      '--remote-debugging-port=0', `--user-data-dir=${profile}`, 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] });
    const endpoint = await new Promise((resolveEndpoint, reject) => {
      let logs = '';
      const timeout = setTimeout(() => reject(new Error(`Chrome startup timeout: ${logs}`)), 30000);
      browser.once('error', error => { clearTimeout(timeout); reject(error); });
      browser.once('exit', code => { clearTimeout(timeout); reject(new Error(`Chrome exited (${code}): ${logs}`)); });
      browser.stderr.on('data', data => {
        logs += data.toString();
        const match = logs.match(/DevTools listening on (ws:\/\/\S+)/);
        if (match) { clearTimeout(timeout); resolveEndpoint(match[1]); }
      });
    });
    socket = new WebSocket(endpoint);
    await new Promise((resolveOpen, reject) => { socket.addEventListener('open', resolveOpen, { once: true }); socket.addEventListener('error', reject, { once: true }); });
    let sequence = 0;
    const pending = new Map();
    const browserErrors = [];
    socket.addEventListener('message', event => {
      const message = JSON.parse(event.data);
      if (message.method === 'Runtime.exceptionThrown') browserErrors.push(message.params.exceptionDetails.exception?.description ?? message.params.exceptionDetails.text);
      const request = pending.get(message.id);
      if (!request) return;
      pending.delete(message.id);
      clearTimeout(request.timeout);
      if (message.error) request.reject(new Error(JSON.stringify(message.error)));
      else request.resolve(message.result);
    });
    function send(method, params = {}, sessionId) {
      return new Promise((resolveResult, reject) => {
        const id = ++sequence;
        const timeout = setTimeout(() => { pending.delete(id); reject(new Error(`CDP timeout: ${method}`)); }, 120000);
        pending.set(id, { resolve: resolveResult, reject, timeout });
        socket.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
      });
    }
    for (const only of [...manifest.packages.filter(pkg => pkg.name !== '@urban-toolkit/autk').map(pkg => pkg.name), null, 'es']) {
      const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
      const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
      await send('Runtime.enable', {}, sessionId);
      await send('Page.enable', {}, sessionId);
      const loaded = new Promise((resolveLoaded, reject) => {
        const timeout = setTimeout(() => reject(new Error('Browser package page load timeout')), 30000);
        const listener = event => {
          const message = JSON.parse(event.data);
          if (message.method === 'Page.loadEventFired' && message.sessionId === sessionId) {
            clearTimeout(timeout); socket.removeEventListener('message', listener); resolveLoaded();
          }
        };
        socket.addEventListener('message', listener);
      });
      const query = only === 'es' ? 'format=es' : only ? `only=${encodeURIComponent(only)}` : '';
      await send('Page.navigate', { url: `http://127.0.0.1:${server.address().port}/page?${query}` }, sessionId);
      await loaded;
      const selected = Object.entries(browserGlobals).filter(([name]) => !only || name === '@urban-toolkit/autk-core' || name === only);
      const objects = selected.map(([name, global]) => `${JSON.stringify(name === '@urban-toolkit/autk' ? 'umbrella' : name.split('-').at(-1))}: window.${global}`).join(', ');
      const guards = selected.map(([, global]) => `if (!window.${global}) throw new Error('Missing UMD global ${global}');`).join('\n');
      const result = await send('Runtime.evaluate', { expression: only === 'es' ? 'window.runPackageChecks()'
        : `(() => { ${guards} return import('/checks.js').then(module => module.checkPackages({${objects}})); })()`, awaitPromise: true, returnByValue: true }, sessionId);
      await send('Target.closeTarget', { targetId });
      if (result.exceptionDetails) throw new Error(`${only ?? 'all UMD'}: ${result.exceptionDetails.exception?.description ?? JSON.stringify(result.exceptionDetails)}\n${browserErrors.join('\n')}`);
      console.log(`Browser ${only ?? 'all UMD'}: ${result.result.value.join(', ')}`);
    }
  } finally {
    socket?.close();
    if (browser?.pid && browser.exitCode === null && browser.signalCode === null) {
      await new Promise(resolveExit => {
        const timeout = setTimeout(() => browser.kill('SIGKILL'), 5000);
        browser.once('exit', () => { clearTimeout(timeout); resolveExit(); });
        browser.kill('SIGTERM');
      });
    }
    await new Promise(resolveClose => server.close(resolveClose));
    await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
}
