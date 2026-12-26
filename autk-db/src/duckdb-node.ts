import * as duckdb from '@duckdb/duckdb-wasm';
import { startupStep } from './duckdb-startup';
import type { AutkDbInitOptions } from './interfaces';

const NODE_PATH_MODULE = 'node:path';
const NODE_WORKER_THREADS_MODULE = 'node:worker_threads';
const NODE_MODULE_MODULE = 'node:module';

export interface NodeWorkerLike {
  on(event: string, listener: (...args: any[]) => void): unknown;
  off(event: string, listener: (...args: any[]) => void): unknown;
  postMessage(data: any, transfer?: any[]): void;
  terminate(): Promise<number> | number;
}

/**
 * Strips module-type flags from `process.execArgv` so the CommonJS `eval: true`
 * DuckDB worker stub starts reliably even under `node --input-type=module`.
 */
export function sanitizeWorkerExecArgv(execArgv: readonly string[]): string[] {
  const sanitized: string[] = [];
  for (let i = 0; i < execArgv.length; i++) {
    const arg = execArgv[i];
    if (arg === '--input-type' || arg === '--experimental-default-type') {
      i += 1;
      continue;
    }
    if (arg.startsWith('--input-type=') || arg.startsWith('--experimental-default-type=')) {
      continue;
    }
    sanitized.push(arg);
  }
  return sanitized;
}

/**
 * Wraps a Node.js `worker_threads.Worker` in a Web Worker-compatible adapter,
 * keying listeners by `(event, handler)` so multi-event handlers do not leak.
 */
export function createNodeWorkerAdapter(nodeWorker: NodeWorkerLike) {
  const listeners = new Map<string, Map<(event: any) => void, (...args: any[]) => void>>();
  const adapter = {
    addEventListener(event: string, handler: (e: any) => void) {
      let eventListeners = listeners.get(event);
      if (!eventListeners) {
        eventListeners = new Map();
        listeners.set(event, eventListeners);
      }
      if (eventListeners.has(handler)) return;
      const wrapped =
        event === 'error'
          ? (err: any) =>
              handler({
                error: err,
                message: err?.message ?? String(err),
                target: adapter,
              })
          : (data: any) => handler({ data, target: adapter });
      eventListeners.set(handler, wrapped);
      nodeWorker.on(event, wrapped);
    },
    removeEventListener(event: string, handler: (e: any) => void) {
      const eventListeners = listeners.get(event);
      const wrapped = eventListeners?.get(handler);
      if (eventListeners && wrapped) {
        nodeWorker.off(event, wrapped);
        eventListeners.delete(handler);
        if (eventListeners.size === 0) {
          listeners.delete(event);
        }
      }
    },
    postMessage(data: any, transfer?: any[]) {
      nodeWorker.postMessage(data, transfer);
    },
    terminate() {
      return nodeWorker.terminate();
    },
  };
  return adapter;
}

/**
 * Loads and instantiates a Node.js DuckDB-Wasm database.
 *
 * @param signal - Cancels startup and releases any worker created by this loader.
 * @returns An initialized `AsyncDuckDB` instance ready to open connections.
 * @throws If the worker fails to start, exits prematurely, or database instantiation fails.
 */
export async function loadDb(_options?: AutkDbInitOptions, signal?: AbortSignal) {
  void _options;
  const [path, { Worker: NodeWorker }, { createRequire }] = await startupStep(signal, () => Promise.all([
    import(/* @vite-ignore */ NODE_PATH_MODULE),
    import(/* @vite-ignore */ NODE_WORKER_THREADS_MODULE),
    import(/* @vite-ignore */ NODE_MODULE_MODULE),
  ]));
  signal?.throwIfAborted();
  const require = createRequire(import.meta.url);
  const dist = path.dirname(require.resolve('@duckdb/duckdb-wasm'));
  const workerPath = path.join(dist, 'duckdb-node-eh.worker.cjs');

  const stub =
    `const { parentPort } = require('node:worker_threads');` +
    `globalThis.postMessage = (msg, transfer) => parentPort.postMessage(msg, transfer);` +
    `parentPort.on('message', (data) => { if (typeof globalThis.onmessage === 'function') globalThis.onmessage({ data }); });` +
    `require(${JSON.stringify(workerPath)});`;
  const nodeWorker = new NodeWorker(stub, {
    eval: true,
    execArgv: sanitizeWorkerExecArgv(process.execArgv),
  });

  const adapter = createNodeWorkerAdapter(nodeWorker);

  let onStartupError: ((err: unknown) => void) | undefined;
  let onStartupExit: ((code: number) => void) | undefined;
  const startupFailure = new Promise<never>((_, reject) => {
    onStartupError = (err: unknown) => {
      reject(err instanceof Error ? err : new Error(`DuckDB Node worker error: ${String(err)}`));
    };
    onStartupExit = (code: number) => {
      reject(new Error(`DuckDB Node worker exited unexpectedly during startup (code ${code}).`));
    };
    nodeWorker.on('error', onStartupError);
    nodeWorker.on('exit', onStartupExit);
  });

  try {
    const db = new duckdb.AsyncDuckDB(new duckdb.VoidLogger(), adapter as unknown as Worker);
    await startupStep(signal, () => Promise.race([db.instantiate(path.join(dist, 'duckdb-eh.wasm')), startupFailure]));
    return db;
  } catch (error) {
    await nodeWorker.terminate();
    throw error;
  } finally {
    if (onStartupError) nodeWorker.off('error', onStartupError);
    if (onStartupExit) nodeWorker.off('exit', onStartupExit);
  }
}
