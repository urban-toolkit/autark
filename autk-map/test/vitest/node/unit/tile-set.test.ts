import { describe, expect, it } from 'vitest';
import { TileSet } from '../../../../src/tile-set';
import type { TileIndex } from '../../../../src/tile-index';

/** Every tile of a zoom inside a tile, row by row, found by trying the whole grid. */
function tilesInside(tile: TileIndex, zoom: number): TileIndex[] {
  const inside: TileIndex[] = [];
  const side = 2 ** (zoom - tile.z);
  for (let y = 0; y < 2 ** zoom; y++) {
    for (let x = 0; x < 2 ** zoom; x++) {
      if (Math.floor(x / side) === tile.x && Math.floor(y / side) === tile.y) inside.push({ z: zoom, x, y });
    }
  }
  return inside;
}

describe('TileSet', () => {
  it('holds every tile of its zoom inside a tile, and gives them up again', () => {
    const set = new TileSet(4);
    const tile = { z: 2, x: 1, y: 2 };
    const inside = tilesInside(tile, 4);

    set.fill(tile, true);
    expect(set.size).toBe(16);
    expect(set.part(tile)).toBe(true);
    expect([...set.snapshot().tiles()]).toEqual(inside);

    set.fill(tile, false);
    expect(set.size).toBe(0);
    expect(set.part(tile)).toBe(false);
    expect([...set.snapshot().tiles()]).toEqual([]);
  });

  it('completes a tile held in part, counting each tile once', () => {
    const set = new TileSet(4);
    const tile = { z: 2, x: 1, y: 2 };
    set.fill({ z: 4, x: 5, y: 9 }, true);
    set.fill({ z: 3, x: 3, y: 5 }, true);
    expect(set.size).toBe(5);
    expect(set.part(tile)).toEqual([[false, false, false, true], false, false, true]);

    expect(set.sizeWith(tile, true)).toBe(16);
    expect(set.sizeWith(tile, false)).toBe(0);
    expect(set.size).toBe(5);

    set.fill(tile, true);
    expect(set.size).toBe(16);
    expect(set.part(tile)).toBe(true);
  });

  it('drops one tile of a block and keeps the others', () => {
    const set = new TileSet(4);
    const tile = { z: 2, x: 1, y: 2 };
    const dropped = { z: 4, x: 6, y: 11 };
    set.fill(tile, true);
    set.fill(dropped, false);
    expect(set.size).toBe(15);
    expect([...set.snapshot().tiles()].sort((a, b) => a.y - b.y || a.x - b.x)).toEqual(tilesInside(tile, 4).filter(t => t.x !== dropped.x || t.y !== dropped.y));
  });

  it('is the same however its tiles came in', () => {
    const tile = { z: 1, x: 1, y: 0 };
    const whole = new TileSet(4);
    whole.fill(tile, true);
    const oneByOne = new TileSet(4);
    for (const each of tilesInside(tile, 4).reverse()) oneByOne.fill(each, true);
    expect(oneByOne.part(tile)).toBe(true);
    expect([...oneByOne.snapshot().tiles()]).toEqual([...whole.snapshot().tiles()]);
  });

  it('knows when it holds one block and nothing else', () => {
    const set = new TileSet(4);
    const tile = { z: 2, x: 1, y: 2 };
    for (const each of tilesInside(tile, 4).slice(1)) set.fill(each, true);
    expect(set.holdsOnly(tile)).toBe(false); // one of its tiles is missing
    set.fill({ z: 4, x: 0, y: 0 }, true);
    expect(set.holdsOnly(tile)).toBe(false); // as many tiles as the block has, but not the same ones
    set.fill(tile, true);
    expect(set.holdsOnly(tile)).toBe(false); // and one more
    set.fill({ z: 4, x: 0, y: 0 }, false);
    expect(set.holdsOnly(tile)).toBe(true);
    expect(set.holdsOnly({ z: 1, x: 0, y: 1 })).toBe(false);
    expect(set.holdsOnly({ z: 3, x: 2, y: 4 })).toBe(false);
  });

  it.each([0, 5, 10])('keeps a compact, immutable block across %i levels at zoom 30', levels => {
    const set = new TileSet(30);
    const edge = 2 ** (30 - levels) - 1;
    const block = { z: 30 - levels, x: edge, y: edge };
    const last = { z: 30, x: 2 ** 30 - 1, y: 2 ** 30 - 1 };
    set.fill(block, true);
    const snapshot = set.snapshot();
    expect(Object.isFrozen(snapshot)).toBe(true);
    expect(snapshot.size).toBe(4 ** levels);
    expect([...snapshot.blocks()]).toEqual([block]);
    const first = snapshot.tiles().next().value!;
    expect(first.x).toBe(2 ** 30 - 2 ** levels);
    first.x = 0;
    set.fill(last, false);
    expect(set.size).toBe(snapshot.size - 1);
    expect(snapshot.has(last)).toBe(true);
    expect(snapshot.has({ ...last, z: 29 })).toBe(false);
    expect(set.snapshot().has(last)).toBe(false);
    expect([...snapshot.blocks()]).toEqual([block]);
  });
});
