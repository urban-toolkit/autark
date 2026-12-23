import { describe, expect, it } from 'vitest';
import { MAX_PICK_ZOOM, TileSet, numberToTile, tileToNumber } from '../../../../src/tile-set';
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

const sorted = (numbers: readonly number[]): number[] => [...numbers].sort((a, b) => a - b);

describe('tile numbers', () => {
  it('count the tiles of a zoom row by row from the north-west corner', () => {
    const rowByRow = tilesInside({ z: 0, x: 0, y: 0 }, 2);
    expect(rowByRow[5]).toEqual({ z: 2, x: 1, y: 1 });
    expect(rowByRow.map(tileToNumber)).toEqual(rowByRow.map((_, i) => i));
    expect(rowByRow.map((_, i) => numberToTile(i, 2))).toEqual(rowByRow);
  });

  it.each([0, 1, 19, MAX_PICK_ZOOM])('are safe integers that read back in every corner of zoom %i', (z) => {
    const last = 2 ** z - 1;
    for (const [x, y] of [[0, 0], [last, 0], [0, last], [last, last]] as const) {
      const number = tileToNumber({ z, x, y });
      expect(Number.isSafeInteger(number)).toBe(true);
      expect(numberToTile(number, z)).toEqual({ z, x, y });
    }
  });

  it.each([
    { z: 3, x: 8, y: 0 }, { z: 3, x: 0, y: -1 }, { z: 3, x: 1.5, y: 0 }, { z: -1, x: 0, y: 0 }, { z: 27, x: 0, y: 0 },
  ])('reject the tile $z/$x/$y', (tile) => {
    expect(() => tileToNumber(tile)).toThrow('A tile number needs a tile inside the grid of a zoom from 0 to 26.');
  });

  it.each([[64, 3], [-1, 3], [1.5, 3], [NaN, 3], [0, 27], [0, 2.5]])('reject the number %d at zoom %d', (number, zoom) => {
    expect(() => numberToTile(number, zoom)).toThrow(`Zoom ${zoom} has no tile number ${number}.`);
  });
});

describe('TileSet', () => {
  it('holds every tile of its zoom inside a tile, and gives them up again', () => {
    const set = new TileSet(4);
    const tile = { z: 2, x: 1, y: 2 };
    const inside = tilesInside(tile, 4).map(tileToNumber);

    set.fill(tile, true);
    expect(set.size).toBe(16);
    expect(set.part(tile)).toBe(true);
    expect(set.numbers()).toEqual(inside);

    set.fill(tile, false);
    expect(set.size).toBe(0);
    expect(set.part(tile)).toBe(false);
    expect(set.numbers()).toEqual([]);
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
    expect(sorted(set.numbers())).toEqual(tilesInside(tile, 4).map(tileToNumber).filter(number => number !== tileToNumber(dropped)));
  });

  it('is the same however its tiles came in', () => {
    const tile = { z: 1, x: 1, y: 0 };
    const whole = new TileSet(4);
    whole.fill(tile, true);
    const oneByOne = new TileSet(4);
    for (const each of tilesInside(tile, 4).reverse()) oneByOne.fill(each, true);
    expect(oneByOne.part(tile)).toBe(true);
    expect(oneByOne.numbers()).toEqual(whole.numbers());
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

  it('counts the world without listing it', () => {
    const set = new TileSet(MAX_PICK_ZOOM);
    set.fill({ z: 0, x: 0, y: 0 }, true);
    expect(set.size).toBe(4 ** 26);
    set.fill({ z: 26, x: 5, y: 7 }, false);
    expect(set.size).toBe(4 ** 26 - 1);
  });
});
