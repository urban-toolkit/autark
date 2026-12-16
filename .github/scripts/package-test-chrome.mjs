import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export async function withPackageTestChrome(run, flags = []) {
    const chrome = process.env.CHROME_BIN ?? (process.platform === 'darwin'
        ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' : '/usr/bin/google-chrome');
    if (!existsSync(chrome)) throw new Error('Chrome not found. Set CHROME_BIN to run browser package tests.');

    const profile = await mkdtemp(join(tmpdir(), 'autark-package-browser-'));
    let browser;
    let socket;
    try {
        browser = spawn(chrome, ['--headless=new', '--no-first-run', '--no-default-browser-check',
            '--remote-debugging-port=0', `--user-data-dir=${profile}`, ...flags, 'about:blank'],
        { stdio: ['ignore', 'ignore', 'pipe'] });
        const endpoint = await new Promise((resolveEndpoint, reject) => {
            let logs = '';
            const timeout = setTimeout(() => reject(new Error(`Chrome startup timeout: ${logs}`)), 30_000);
            browser.once('error', error => { clearTimeout(timeout); reject(error); });
            browser.once('exit', code => { clearTimeout(timeout); reject(new Error(`Chrome exited (${code}): ${logs}`)); });
            browser.stderr.on('data', data => {
                logs += data.toString();
                const match = logs.match(/DevTools listening on (ws:\/\/\S+)/);
                if (match) {
                    clearTimeout(timeout);
                    resolveEndpoint(match[1]);
                }
            });
        });

        socket = new WebSocket(endpoint);
        await new Promise((resolveOpen, reject) => {
            socket.addEventListener('open', resolveOpen, { once: true });
            socket.addEventListener('error', reject, { once: true });
        });
        let sequence = 0;
        const pending = new Map();
        const browserErrors = [];
        socket.addEventListener('message', event => {
            const message = JSON.parse(event.data);
            if (message.method === 'Runtime.exceptionThrown') {
                const details = message.params.exceptionDetails;
                browserErrors.push(details.exception?.description ?? details.text);
            }
            const request = pending.get(message.id);
            if (!request) return;
            pending.delete(message.id);
            clearTimeout(request.timeout);
            if (message.error) request.reject(new Error(JSON.stringify(message.error)));
            else request.resolve(message.result);
        });
        socket.addEventListener('close', () => {
            for (const request of pending.values()) {
                clearTimeout(request.timeout);
                request.reject(new Error('Chrome disconnected'));
            }
            pending.clear();
        });
        function send(method, params = {}, sessionId) {
            return new Promise((resolveResult, reject) => {
                const id = ++sequence;
                const timeout = setTimeout(() => {
                    pending.delete(id);
                    reject(new Error(`CDP timeout: ${method}`));
                }, 60_000);
                pending.set(id, { resolve: resolveResult, reject, timeout });
                socket.send(JSON.stringify({ id, method, params, sessionId }));
            });
        }
        async function openPage(url, sessionId) {
            await send('Page.enable', {}, sessionId);
            let listener;
            let timeout;
            const loaded = new Promise((resolveLoaded, reject) => {
                timeout = setTimeout(() => reject(new Error(`Chrome page load timeout: ${url}`)), 30_000);
                listener = event => {
                    const message = JSON.parse(event.data);
                    if (message.method === 'Page.loadEventFired' && message.sessionId === sessionId) resolveLoaded();
                };
                socket.addEventListener('message', listener);
            });
            try {
                const [navigation] = await Promise.all([send('Page.navigate', { url }, sessionId), loaded]);
                if (navigation.errorText) throw new Error(navigation.errorText);
            } finally {
                clearTimeout(timeout);
                socket.removeEventListener('message', listener);
            }
        }
        await run({ send, openPage, browserErrors });
    } finally {
        socket?.close();
        if (browser?.pid && browser.exitCode === null && browser.signalCode === null) {
            await new Promise(resolveExit => {
                const timeout = setTimeout(() => browser.kill('SIGKILL'), 5000);
                browser.once('exit', () => { clearTimeout(timeout); resolveExit(); });
                browser.kill('SIGTERM');
            });
        }
        await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    }
}
