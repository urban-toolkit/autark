import { readFile } from 'node:fs/promises';
import { vi } from 'vitest';

// Read once per worker. The loader consumes a new response on each PBF pass.
const bytes = readFile(new URL('../../../gallery/public/data/lower_mnt.osm.pbf', import.meta.url));

export async function lowerManhattanPbf() {
  return new Uint8Array(await bytes);
}

export async function serveLowerManhattan() {
  const data = await lowerManhattanPbf();
  vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response(data));
}
