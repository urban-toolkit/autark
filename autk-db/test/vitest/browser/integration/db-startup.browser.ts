import { AutkDb } from '@urban-toolkit/autk-db';
import { duckdbBundles } from 'virtual:autark-db-assets';
import { expect, it, vi } from 'vitest';

it('releases every worker script after a stalled start and a successful restart', async () => {
  const db = new AutkDb();
  const channel = new BroadcastChannel(crypto.randomUUID());
  // Acknowledge receipt separately so DuckDB never receives a reply to INSTANTIATE.
  const worker = URL.createObjectURL(new Blob([
    `const channel = new BroadcastChannel(${JSON.stringify(channel.name)});
     self.onmessage = event => channel.postMessage(event.data.type);`,
  ], { type: 'text/javascript' }));
  const create = vi.spyOn(URL, 'createObjectURL');
  const revoke = vi.spyOn(URL, 'revokeObjectURL');
  const terminate = vi.spyOn(Worker.prototype, 'terminate');
  try {
    const silent = { mvp: { ...duckdbBundles.mvp, mainWorker: worker } };
    const early = expect(db.init({ duckdbBundles: silent })).rejects.toThrow('Database was destroyed during initialization.');
    await db.destroy();
    await early;
    expect(create).not.toHaveBeenCalled();
    expect(terminate).not.toHaveBeenCalled();

    for (let attempt = 0; attempt < 2; attempt++) {
      const received = new Promise<string>(resolve => { channel.onmessage = event => resolve(event.data); });
      const start = db.init({ duckdbBundles: silent });
      const rejected = expect(start).rejects.toThrow('Database was destroyed during initialization.');
      await expect(received).resolves.toBe('INSTANTIATE');
      await db.destroy();
      await rejected;
      expect(terminate).toHaveBeenCalledTimes(attempt + 1);
      expect(revoke).toHaveBeenCalledTimes(attempt + 1);
      expect(revoke).toHaveBeenLastCalledWith(create.mock.results[attempt].value);
    }
    await db.init({ duckdbBundles });
    expect(db.getWorkspaces()).toEqual(['autk']);
    await db.destroy();
    expect(terminate).toHaveBeenCalledTimes(3);
    expect(create).toHaveBeenCalledTimes(3);
    expect(revoke).toHaveBeenCalledTimes(3);
    expect(revoke).toHaveBeenLastCalledWith(create.mock.results[2].value);
  } finally {
    channel.close();
    vi.restoreAllMocks();
    URL.revokeObjectURL(worker);
    await db.destroy();
  }
});
