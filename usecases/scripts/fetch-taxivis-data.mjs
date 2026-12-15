// Downloads the full datasets (too large for git) from the GitHub release into usecases/.cache/taxivis:
//   npm run fetch:taxivis -w usecases              every dataset listed in public/data/datasets.json that is not here yet
//   npm run fetch:taxivis -w usecases -- blizzard  only these dataset ids
// Each file is stored gzipped on the release and unpacked here; a file already present with the size its
// metadata records is skipped.
import { createWriteStream } from 'node:fs';
import { mkdir, readFile, rename, stat, unlink } from 'node:fs/promises';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { createGunzip } from 'node:zlib';

const RELEASE = 'https://github.com/ctsilva/taxivis-autark/releases/download/data-2013';
const METADATA = new URL('../public/data/taxivis/', import.meta.url);
const DIR = new URL('../.cache/taxivis/', import.meta.url);

const datasets = JSON.parse(await readFile(new URL('datasets.json', METADATA), 'utf8'));
const wanted = process.argv.slice(2);
if (!wanted.length) wanted.push('jan', 'blizzard');
const unknown = wanted.filter(id => !datasets.some(d => d.id === id));
if (unknown.length) {
  console.error(`Unknown dataset ${unknown.join(', ')}; the ids are ${datasets.map(d => d.id).join(', ')}.`);
  process.exit(1);
}

const sizeOf = async url => { try { return (await stat(url)).size; } catch { return -1; } };

await mkdir(DIR, { recursive: true });

for (const d of datasets.filter(d => !wanted.length || wanted.includes(d.id))) {
  const meta = JSON.parse(await readFile(new URL(d.meta, METADATA), 'utf8'));
  const target = new URL(meta.file, DIR);
  if (await sizeOf(target) === meta.bytes) { console.log(`${meta.file}: already here`); continue; }
  const url = `${RELEASE}/${meta.file}.gz`;
  console.log(`${meta.file}: downloading ${url} (${(meta.bytes / 1e6).toFixed(0)} MB once unpacked)...`);
  const res = await fetch(url);
  if (!res.ok || !res.body) { console.error(`${meta.file}: download failed, HTTP ${res.status}`); process.exitCode = 1; continue; }
  const part = new URL(`${meta.file}.part`, DIR);       // only a complete file takes the real name
  try {
    await pipeline(Readable.fromWeb(res.body), createGunzip(), createWriteStream(part));
    const got = await sizeOf(part);
    if (got !== meta.bytes) throw new Error(`unpacked to ${got} bytes, expected ${meta.bytes}`);
    await rename(part, target);
    console.log(`${meta.file}: done`);
  } catch (e) {
    await unlink(part).catch(() => {});
    console.error(`${meta.file}: ${e instanceof Error ? e.message : e}`);
    process.exitCode = 1;
  }
}
