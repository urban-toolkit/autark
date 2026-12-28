// Serves a probe page with one or two builds of autk-compute and prints what one of its functions returns.
// node drive.mjs <function> [json argument] ; CORE, V5 and NEXT name dist folders.
import { spawn } from 'node:child_process';
import { createReadStream, existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const probe = dirname(fileURLToPath(import.meta.url)), S = process.env.SCRATCH ?? dirname(probe);
const folders = {
  core: process.env.CORE ?? `${S}/npm/core/package/dist`,
  v5: process.env.V5 ?? `${S}/npm/compute/package/dist`,
  next: process.env.NEXT ?? `${S}/dist-new`,
  probe,
  urbane: process.env.SCENE ?? `${S}/no-scene`,
};
const types = { html: 'text/html', js: 'text/javascript', cjs: 'text/javascript', json: 'application/json' };
const server = createServer((request, response) => {
  const [, folder, ...rest] = decodeURIComponent(request.url.split('?')[0]).split('/');
  const file = folders[folder] && join(folders[folder], rest.join('/'));
  if (!file || rest.includes('..') || !existsSync(file)) { response.writeHead(404).end(); return; }
  response.writeHead(200, { 'content-type': types[file.split('.').pop()] ?? 'application/octet-stream' });
  createReadStream(file).pipe(response);
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const url = `http://127.0.0.1:${server.address().port}/probe/page.html`;
const chrome = process.env.CHROME_BIN ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const profile = mkdtempSync(`${S}/chrome-`);
const flags = process.env.CHROME_FLAGS ? process.env.CHROME_FLAGS.split(' ') : [];
const browser = spawn(chrome, ['--headless=new', '--enable-unsafe-webgpu', '--no-first-run', '--no-default-browser-check', ...flags,
  '--js-flags=--max-old-space-size=8192', '--remote-debugging-port=0', `--user-data-dir=${profile}`, 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] });
let status = 0;
try {
  const endpoint = await new Promise((resolve, reject) => {
    let logs = '';
    const timer = setTimeout(() => reject(new Error('no browser: ' + logs)), 30000);
    browser.stderr.on('data', (data) => {
      logs += data;
      const match = logs.match(/DevTools listening on (ws:\/\/\S+)/);
      if (match) { clearTimeout(timer); resolve(match[1]); }
    });
  });
  const socket = new WebSocket(endpoint);
  await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; });
  let id = 0;
  const pending = new Map(), waiting = new Map();
  socket.onmessage = ({ data }) => {
    const message = JSON.parse(data);
    if (message.method === 'Runtime.consoleAPICalled') console.error('  page:', message.params.args.map((a) => a.value ?? a.description).join(' ').slice(0, 300));
    waiting.get(message.method)?.();
    const call = pending.get(message.id);
    if (!call) return;
    pending.delete(message.id);
    if (message.error) call.reject(new Error(JSON.stringify(message.error))); else call.resolve(message.result);
  };
  const send = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
    pending.set(++id, { resolve, reject });
    socket.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
  });
  const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
  await send('Runtime.enable', {}, sessionId);
  await send('Page.enable', {}, sessionId);
  const loaded = new Promise((resolve) => waiting.set('Page.loadEventFired', resolve));
  await send('Page.navigate', { url }, sessionId);
  await loaded;
  const limit = Number(process.env.LIMIT ?? 100) * 1000;
  const start = Date.now();
  const result = await Promise.race([
    send('Runtime.evaluate', { expression: `probe[${JSON.stringify(process.argv[2])}](${process.argv[3] ?? ''})`, awaitPromise: true, returnByValue: true }, sessionId),
    new Promise((_, reject) => setTimeout(() => reject(new Error(`ran past ${limit / 1000} s`)), limit).unref()),
  ]);
  if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description ?? JSON.stringify(result.exceptionDetails));
  const text = JSON.stringify(result.result.value, null, 1);
  if (process.env.OUT) writeFileSync(process.env.OUT, text);
  console.log(process.env.OUT ? `${text.length} characters in ${process.env.OUT}` : text);
  console.log(`${process.argv[2]}: ${(Date.now() - start) / 1000} s`);
  socket.close();
} catch (error) {
  console.log('FAILED', error?.stack ?? error);
  status = 1;
} finally {
  browser.kill('SIGTERM');
  await new Promise((resolve) => { const timer = setTimeout(() => { browser.kill('SIGKILL'); resolve(); }, 5000); browser.once('exit', () => { clearTimeout(timer); resolve(); }); });
  server.close();
  rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
process.exit(status);
