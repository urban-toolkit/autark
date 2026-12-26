/**
 * DuckDB can leave a request pending when its worker stops responding.
 * Race each startup request where its resources are owned so cancellation
 * reaches the same cleanup path as a failed request.
 */
export async function startupStep<T>(signal: AbortSignal | undefined, request: () => Promise<T>): Promise<T> {
  if (!signal) return request();
  signal.throwIfAborted();

  let onAbort!: () => void;
  const aborted = new Promise<never>((_, reject) => {
    onAbort = () => reject(signal.reason);
    signal.addEventListener('abort', onAbort, { once: true });
  });
  try {
    return await Promise.race([request(), aborted]);
  } finally {
    signal.removeEventListener('abort', onAbort);
  }
}
