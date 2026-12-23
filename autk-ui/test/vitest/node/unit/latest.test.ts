import { describe, expect, it } from 'vitest';
import { Latest, Opening } from '../../../../src/index';

function deferred<T = void>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe('Latest', () => {
  it('marks an older reading obsolete when a newer one starts', async () => {
    const reading = new Latest();
    const shown: Array<[string, number]> = [];
    const read = async (point: string, done: ReturnType<typeof deferred<number>>) => {
      const current = reading.start();
      const value = await done.promise;
      if (current()) shown.push([point, value]);
    };
    const a = deferred<number>();
    const b = deferred<number>();
    const first = read('A', a);
    const second = read('B', b);
    b.resolve(0.2);
    a.resolve(1.5);
    await Promise.all([first, second]);
    expect(shown).toEqual([['B', 0.2]]);
  });

  it('aborts older signals on newer start and on cancel', () => {
    const reading = new Latest();
    const first = reading.start();
    expect(first.signal.aborted).toBe(false);
    const second = reading.start();
    expect(first.signal.aborted).toBe(true);
    expect(second()).toBe(true);
    reading.cancel();
    expect(second.signal.aborted).toBe(true);
    expect(second()).toBe(false);
  });

  it('handles a reentrant start() inside an abort listener without leaving two current tickets', () => {
    const reading = new Latest();
    const first = reading.start();
    let nested: ReturnType<Latest['start']> | undefined;
    first.signal.addEventListener('abort', () => {
      nested = reading.start();
    });

    const outer = reading.start();
    expect(first()).toBe(false);
    expect(outer()).toBe(false);
    expect(outer.signal.aborted).toBe(true);
    expect(nested?.()).toBe(true);
    expect(nested?.signal.aborted).toBe(false);

    reading.cancel();
    expect(nested?.()).toBe(false);
    expect(nested?.signal.aborted).toBe(true);
  });

  it('preserves a reentrant start() triggered during cancel()', () => {
    const reading = new Latest();
    const first = reading.start();
    let nested: ReturnType<Latest['start']> | undefined;
    first.signal.addEventListener('abort', () => {
      nested = reading.start();
    });

    reading.cancel();
    expect(first()).toBe(false);
    expect(nested?.()).toBe(true);
    expect(nested?.signal.aborted).toBe(false);

    reading.cancel();
    expect(nested?.()).toBe(false);
    expect(nested?.signal.aborted).toBe(true);
  });
});

describe('Opening', () => {
  it('serializes rapid close and reopen so at most one start runs at a time', async () => {
    const live = new Set<{ n: number }>();
    const events: string[] = [];
    const opening = new Opening<{ n: number }>((map) => {
      live.delete(map);
      events.push(`dispose:${map.n}`);
    });
    const starts: Array<ReturnType<typeof deferred<void>>> = [];
    const start = () => {
      const d = deferred<void>();
      const n = starts.length + 1;
      starts.push(d);
      events.push(`start:${n}`);
      return d.promise.then(() => {
        const map = { n };
        live.add(map);
        return map;
      });
    };
    const ready: Array<{ n: number }> = [];

    const first = opening.open(start, (m) => ready.push(m)); // split view on
    opening.close(); // off while first is still initializing
    const second = opening.open(start, (m) => ready.push(m)); // on again immediately

    // Second start must wait for first start + disposal to finish before running
    expect(starts).toHaveLength(1);

    starts[0].resolve();
    expect(await first).toBeNull();
    await new Promise((r) => setTimeout(r, 0));

    // Now the first map is disposed and the second start has begun
    expect(events).toEqual(['start:1', 'dispose:1', 'start:2']);
    const third = opening.open(start, (m) => ready.push(m)); // shares the second start
    expect(starts).toHaveLength(2);

    starts[1].resolve();
    const [b, c] = await Promise.all([second, third]);
    expect(b).toBe(c);
    expect(live.size).toBe(1);
    expect(ready).toEqual([b]);
  });

  it('skips a queued reopen if closed again before the previous start settles', async () => {
    const disposed: number[] = [];
    const opening = new Opening<number>((id) => disposed.push(id));
    const firstGate = deferred<void>();
    let calls = 0;

    const first = opening.open(async () => {
      calls++;
      await firstGate.promise;
      return 1;
    }, () => {});
    opening.close();
    const second = opening.open(async () => {
      calls++;
      return 2;
    }, () => {});
    opening.close();

    firstGate.resolve();
    expect(await first).toBeNull();
    expect(await second).toBeNull();
    expect(calls).toBe(1);
    expect(disposed).toEqual([1]);
  });

  it('rejects on failed start, frees the slot, and allows retry', async () => {
    const opening = new Opening<string>(() => {});
    await expect(opening.open(() => Promise.reject(new Error('no GPU')), () => {})).rejects.toThrow('no GPU');
    expect(await opening.open(() => Promise.resolve('map'), () => {})).toBe('map');
  });

  it('releases a resource on setup failure and accepts a falsy resource', async () => {
    const released: number[] = [];
    const opening = new Opening<number>((value) => released.push(value));
    await expect(
      opening.open(
        () => {
          throw new Error('startup');
        },
        () => {},
      ),
    ).rejects.toThrow('startup');
    await expect(
      opening.open(
        async () => 0,
        () => {
          throw new Error('setup');
        },
      ),
    ).rejects.toThrow('setup');
    expect(released).toEqual([0]);
    await opening.open(async () => 0, () => {});
    expect(
      await opening.open(
        () => {
          throw new Error('already open');
        },
        () => {},
      ),
    ).toBe(0);
    opening.close();
    expect(released).toEqual([0, 0]);
  });
});

it('shares the pending initialization with a synchronous nested open', async () => {
  const opening = new Opening<number>(() => {});
  let nested: Promise<number | null> | undefined;
  const init = () => opening.open(async () => 2, () => {});
  const first = opening.open(async () => {
    nested = init();
    return 1;
  }, () => {});
  expect(nested).toBe(first);
  await expect(first).resolves.toBe(1);
});

it('keeps a reopened panel alive when the old setup closes itself and fails', async () => {
  const released: string[] = [];
  const panel = new Opening<string>(item => released.push(item));
  let reopened!: Promise<string | null>;
  const first = panel.open(async () => 'old', () => {
    panel.close();
    reopened = panel.open(async () => 'new', () => {});
    throw new Error('old setup failed');
  });
  await expect(first).rejects.toThrow('old setup failed');
  await expect(reopened).resolves.toBe('new');
  expect(released).toEqual(['old']);
  panel.close();
  panel.close();
  expect(released).toEqual(['old', 'new']);
});
