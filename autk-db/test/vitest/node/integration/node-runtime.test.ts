import { execFileSync } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HttpCache } from '../../../../src/http-cache';
import { createNodeWorkerAdapter, sanitizeWorkerExecArgv, type NodeWorkerLike } from '../../../../src/duckdb-node';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('Node.js runtime support (R11)', () => {
  it('HttpCache never throws in Node.js when self and caches are undefined', async () => {
    vi.stubGlobal('self', undefined);
    vi.stubGlobal('caches', undefined);

    const cache = new HttpCache<string>('r11-node-test', 60_000);
    await expect(cache.get('missing')).resolves.toBeNull();
    await expect(cache.set('k', 'v')).resolves.toBeUndefined();
    await expect(cache.delete('k')).resolves.toBeUndefined();
  });

  it('HttpCache uses globalThis.caches when available without requiring self', async () => {
    const store = new Map<string, Response>();
    vi.stubGlobal('self', undefined);
    vi.stubGlobal('caches', {
      open: vi.fn(async () => ({
        match: vi.fn(async (req: Request) => store.get(req.url)),
        put: vi.fn(async (req: Request, res: Response) => { store.set(req.url, res); }),
        delete: vi.fn(async (req: Request) => store.delete(req.url)),
      })),
    });

    const cache = new HttpCache<{ ok: boolean }>('r11-cache-test', 60_000);
    await cache.set('item', { ok: true });
    await expect(cache.get('item')).resolves.toEqual({ ok: true });
    await cache.delete('item');
    await expect(cache.get('item')).resolves.toBeNull();
  });

  it('sanitizeWorkerExecArgv strips module-type flags while preserving other Node flags', () => {
    expect(sanitizeWorkerExecArgv([
      '--max-old-space-size=4096',
      '--input-type=module',
      '--input-type',
      'module',
      '--experimental-default-type=module',
      '--experimental-default-type',
      'module',
      '--trace-warnings',
    ])).toEqual(['--max-old-space-size=4096', '--trace-warnings']);
  });

  it('createNodeWorkerAdapter keys listeners by (event, handler) without leaking or detaching the wrong event', () => {
    const emitter = new EventEmitter();
    const mockWorker: NodeWorkerLike = {
      on: (event, listener) => emitter.on(event, listener),
      off: (event, listener) => emitter.off(event, listener),
      postMessage: vi.fn(),
      terminate: vi.fn(() => 0),
    };

    const adapter = createNodeWorkerAdapter(mockWorker);
    const received: unknown[] = [];
    const sharedHandler = (e: any) => received.push(e);

    adapter.addEventListener('message', sharedHandler);
    adapter.addEventListener('message', sharedHandler); // Deduplicated
    adapter.addEventListener('error', sharedHandler);

    expect(emitter.listenerCount('message')).toBe(1);
    expect(emitter.listenerCount('error')).toBe(1);

    adapter.removeEventListener('message', sharedHandler);
    expect(emitter.listenerCount('message')).toBe(0);
    expect(emitter.listenerCount('error')).toBe(1);

    emitter.emit('error', new Error('boom'));
    expect(received).toHaveLength(1);
    expect((received[0] as { message: string }).message).toBe('boom');

    adapter.removeEventListener('error', sharedHandler);
    expect(emitter.listenerCount('error')).toBe(0);
  });

  it('starts built AutkDb Node worker cleanly under `node --input-type=module` without shimming self', () => {
    const distNode = resolve(import.meta.dirname, '../../../../dist/node.js');
    const output = execFileSync(
      process.execPath,
      [
        '--input-type=module',
        '-e',
        `
          import { AutkDb } from ${JSON.stringify(distNode)};
          if (typeof self !== 'undefined') throw new Error('expected self to be undefined');
          const db = new AutkDb();
          try {
            await db.init();
            const rows = await db.rawQuery({ query: 'SELECT 42 AS answer', output: { type: 'RETURN_OBJECT' } });
            console.log(JSON.stringify({ mode: 'full', answer: rows[0].answer }));
          } catch (err) {
            const message = err instanceof Error ? err.message : String(err);
            // In offline sandboxes, spatial extension download fails only AFTER worker startup and WASM instantiation succeed.
            if (!message.includes('spatial.duckdb_extension.wasm')) throw err;
            console.log(JSON.stringify({ mode: 'offline-after-wasm-init' }));
          } finally {
            await db.destroy();
          }
        `,
      ],
      { encoding: 'utf8', timeout: 30_000 },
    );
    const lastLine = output.trim().split('\n').at(-1) ?? '';
    const parsed = JSON.parse(lastLine);
    expect(['full', 'offline-after-wasm-init']).toContain(parsed.mode);
    if (parsed.mode === 'full') expect(parsed.answer).toBe(42);
  }, 30_000);
});

it('cancels Node startup before creation and during instantiation without duplicate termination or unhandled rejections', () => {
  // Isolate the worker hooks and make late unhandled rejections fail the child process.
  const distNode = resolve(import.meta.dirname, '../../../../dist/node.js');
  execFileSync(process.execPath, ['--unhandled-rejections=strict', '--input-type=module', '-e', `
    import assert from 'node:assert/strict';
    import { once } from 'node:events';
    import { Worker } from 'node:worker_threads';
    import { AutkDb } from ${JSON.stringify(distNode)};

    const db = new AutkDb();
    const terminated = [];
    const terminate = Worker.prototype.terminate;
    Worker.prototype.terminate = function () {
      terminated.push(this);
      return terminate.call(this);
    };
    const first = db.init();
    await db.destroy();
    await assert.rejects(first, /destroyed during initialization/);

    const blocked = new Promise(resolve => {
      Worker.prototype.postMessage = function (message) {
        assert.equal(message.type, 'INSTANTIATE');
        resolve(this);
      };
    });
    const second = db.init();
    const worker = await blocked;
    const exited = once(worker, 'exit');
    await db.destroy();
    await assert.rejects(second, /destroyed during initialization/);
    await exited;
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(terminated.length, 1);
    assert.equal(terminated[0], worker);
  `], { timeout: 10_000 });
}, 15_000);
