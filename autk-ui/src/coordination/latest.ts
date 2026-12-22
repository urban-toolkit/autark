// Asynchronous work that a newer request makes obsolete: reading a point that the user has since replaced, or opening a
// map that the user has since closed. Each request takes a ticket; only the newest ticket is still current, so work
// that finishes late can tell that it must not touch the screen.

/** Whether a request is still the newest; `signal` aborts when it is not, to stop work such as a fetch early. */
export type Current = (() => boolean) & { readonly signal: AbortSignal };

/**
 * Requests where only the newest counts, such as reading a raster at the point the user clicked last.
 *
 * Check `current()` after every await, before touching the screen. Read everything the result depends on (the
 * scenario, the frame) before the first await, so the result is shown against what was on screen when it started.
 */
export class Latest {
  private count = 0;
  private controller: AbortController | null = null;

  /** Start a request: the returned function says whether it is still the newest one. */
  start(): Current {
    const previous = this.controller;
    const mine = ++this.count;
    const controller = new AbortController();
    this.controller = controller;
    previous?.abort();
    return Object.assign(() => mine === this.count, { signal: controller.signal });
  }

  /** Make every pending request obsolete (the point was cleared, the split view closed), and abort its signal. */
  cancel(): void {
    const previous = this.controller;
    this.count++;
    this.controller = null;
    previous?.abort();
  }
}

/**
 * Something that takes a while to start and that the user can cancel meanwhile, such as the right map of a split
 * view, which needs a WebGPU device and its data before it can draw.
 *
 * - Strictly at most one start runs at a time; callers during a start share it, and a reopen after `close()` waits
 *   for any in-flight start (and its disposal) to settle before starting again.
 * - `close()` disposes of the open item, or of the item a start is making once it is ready, so nothing leaks however
 *   fast the user toggles.
 * - A start that fails rejects (and should clean up what it made); the next `open` tries again.
 */
export class Opening<T> {
  private item: T | null = null;
  private pending: Promise<T | null> | null = null;
  private settling: Promise<void> | null = null;
  private readonly latest = new Latest();

  constructor(private readonly dispose: (item: T) => void) {}

  /**
   * The item, started by `start` unless it is open or starting already. `ready` runs once, when the start that is
   * still wanted finishes. Resolves to null when it was cancelled; a failed start rejects, and can be tried again.
   */
  open(start: () => Promise<T>, ready: (item: T) => void): Promise<T | null> {
    if (this.item !== null) return Promise.resolve(this.item);
    if (this.pending) return this.pending;
    const current = this.latest.start();
    const previous = this.settling;

    const run = async (): Promise<T | null> => {
      if (previous) await previous;
      if (!current()) return null;
      const item = await start();
      if (!current()) {
        this.dispose(item);
        return null;
      }
      this.item = item;
      try {
        ready(item);
      } catch (error) {
        if (current()) this.close();
        throw error;
      }
      return current() ? item : null;
    };

    let begin!: () => void;
    const pending = new Promise<T | null>((resolve) => {
      begin = () => resolve(run());
    }).finally(() => {
      if (this.pending === pending) this.pending = null;
    });
    const settled = pending.then(
      () => undefined,
      () => undefined,
    );
    this.settling = settled;
    void settled.then(() => {
      if (this.settling === settled) this.settling = null;
    });
    this.pending = pending;
    begin();
    return pending;
  }

  /** Cancel a start in progress and dispose of the open item. */
  close(): void {
    this.latest.cancel();
    this.pending = null;
    const item = this.item;
    this.item = null;
    if (item !== null) this.dispose(item);
  }
}
