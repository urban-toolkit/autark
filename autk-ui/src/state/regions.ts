import { custom, type Codec } from './codecs';

type Point = [number, number];
type Ring = Point[];

export interface RingOptions {
  digits: number;
  /** Slash-separated pairs use compact decimal text as in TaxiVis. */
  separator?: ',' | '/';
  /** Require an explicit closing point. Otherwise preserve open or closed input. */
  requireClosed?: boolean;
  geographic?: boolean;
}

function hasArea(points: Ring): boolean {
  const [x, y] = points[0];
  let twiceArea = 0;
  for (let i = 2; i < points.length; i++) {
    const [a, b] = points[i - 1], [c, d] = points[i];
    twiceArea += (a - x) * (d - y) - (b - y) * (c - x);
  }
  return Number.isFinite(twiceArea) && twiceArea !== 0;
}

/** Preserve order and closure. Check area both before and after rounding to URL precision. */
export function ringParam({ digits, separator = ',', requireClosed, geographic }: RingOptions): Codec<Ring | null> {
  if (!Number.isInteger(digits) || digits < 0 || digits > 15) throw new RangeError('Invalid ring precision');
  const scale = 10 ** digits;
  const write = (n: number) => separator === '/' ? String(Math.round(n * scale) / scale) : n.toFixed(digits);
  function encode(points: Ring): string {
    const first = points[0], last = points[points.length - 1];
    if (points.length < 3 || (requireClosed && (first[0] !== last[0] || first[1] !== last[1]))
      || points.some(([x, y]) => !Number.isFinite(x) || !Number.isFinite(y)
        || (geographic && (Math.abs(x) > 180 || Math.abs(y) > 90))) || !hasArea(points)) {
      throw new RangeError('Invalid polygon ring');
    }
    const pairs = points.map(([x, y]) => [write(x), write(y)]);
    if (!hasArea(pairs.map(([x, y]) => [Number(x), Number(y)]))) {
      throw new RangeError('Polygon collapses at URL precision');
    }
    return pairs.map(pair => pair.join(',')).join(separator);
  }
  return custom<Ring | null>(raw => {
    if (!raw) return null;
    const chunks = raw.split(separator);
    if (separator === '/' && chunks.some(chunk => chunk.split(',').length !== 2)) return null;
    const parts = separator === '/' ? chunks.flatMap(chunk => chunk.split(',')) : chunks;
    if (parts.length % 2 || parts.some(part => !part.trim())) return null;
    const points: Ring = [];
    for (let i = 0; i < parts.length; i += 2) points.push([Number(parts[i]), Number(parts[i + 1])]);
    try { encode(points); } catch { return null; }
    return points;
  }, points => points === null ? null : encode(points));
}

/** Independent rings separated by semicolons, as used by Urban Pulse. */
export function ringsParam(options: RingOptions): Codec<readonly Ring[]> {
  const ring = ringParam(options);
  return custom<readonly Ring[]>(raw => {
    if (!raw) return [];
    const rings = raw.split(';').map(chunk => ring.parse(chunk));
    return rings.every((item): item is Ring => item !== null) ? rings : [];
  }, rings => rings.length ? rings.map(item => ring.format(item)).join(';') : null);
}

/** Each polygon stores its exterior then holes separated by semicolons. A pipe starts a new polygon. */
export function polygonsParam(options: RingOptions): Codec<readonly (readonly Ring[])[]> {
  const polygon = ringsParam(options);
  return custom<readonly (readonly Ring[])[]>(raw => {
    if (!raw) return [];
    const polygons = raw.split('|').map(chunk => polygon.parse(chunk));
    return polygons.every(item => item.length) ? polygons : [];
  }, polygons => {
    if (polygons.some(item => !item.length)) throw new RangeError('Missing polygon exterior');
    return polygons.length ? polygons.map(item => polygon.format(item)).join('|') : null;
  });
}
