import { describe, expect, it } from 'vitest';
import { lonLatToCrs } from '@urban-toolkit/autk-core';
import { buildTileMarks } from '../../../../src/tile-marks';
import { tileLonLatBounds } from '../../../../src/tile-index';
import type { TileIndex } from '../../../../src/tile-index';
import { TileSet } from '../../../../src/tile-set';

const CRS = 'EPSG:3857';
/** A tile the view draws, which holds 16 tiles of zoom 19: columns 134400 to 134403 and rows 194800 to 194803. */
const VIEW = { z: 17, x: 33_600, y: 48_700 };
const inView = (column: number, row: number): TileIndex => ({ z: 19, x: 134_400 + column, y: 194_800 + row });

function setOf(zoom: number, ...tiles: TileIndex[]): TileSet {
  const set = new TileSet(zoom);
  for (const tile of tiles) set.fill(tile, true);
  return set;
}

interface Box { west: number; south: number; east: number; north: number }
interface Segment { from: [number, number]; to: [number, number]; state: number; startsHere: boolean; endsHere: boolean }

/** The map's origin: the north-west corner of the first tile of the view. */
const originOf = (tile: TileIndex, crs: string): [number, number] => {
  const { west, north } = tileLonLatBounds(tile);
  const [x, y] = lonLatToCrs(crs, west, north);
  return [x!, y!];
};

/** Sides of a tile, relative to the origin. */
function boxOf(tile: TileIndex, origin = originOf(VIEW, CRS)): Box {
  const { west, south, east, north } = tileLonLatBounds(tile);
  const [minX, minY] = lonLatToCrs(CRS, west, south);
  const [maxX, maxY] = lonLatToCrs(CRS, east, north);
  return { west: minX! - origin[0], south: minY! - origin[1], east: maxX! - origin[0], north: maxY! - origin[1] };
}

const closeTo = (box: Box): Box => ({
  west: expect.closeTo(box.west, 2), south: expect.closeTo(box.south, 2), east: expect.closeTo(box.east, 2), north: expect.closeTo(box.north, 2),
});

function marks(tiles: TileIndex[], selected: TileSet, hovered = new TileSet(selected.zoom), crs = CRS): { quads: Array<Box & { state: number }>; segments: Segment[] } {
  const { fills, outlines } = buildTileMarks(tiles, selected, hovered, crs, originOf(tiles[0]!, crs));
  const quads = [];
  for (let i = 0; i < fills.length; i += 9) {
    const [nwX, nwY, neX, , , swY, , , state] = fills.subarray(i, i + 9);
    quads.push({ west: nwX!, south: swY!, east: neX!, north: nwY!, state: state! });
  }
  const segments: Segment[] = [];
  for (let i = 0; i < outlines.length; i += 7) {
    const [x0, y0, x1, y1, state, starts, ends] = outlines.subarray(i, i + 7);
    segments.push({ from: [x0!, y0!], to: [x1!, y1!], state: state!, startsHere: starts === 1, endsHere: ends === 1 });
  }
  return { quads, segments };
}

describe('buildTileMarks', () => {
  it('marks nothing where nothing is selected or hovered', () => {
    expect(marks([VIEW], new TileSet(19))).toEqual({ quads: [], segments: [] });
    expect(marks([VIEW], setOf(19, { ...VIEW, x: VIEW.x + 1 }))).toEqual({ quads: [], segments: [] });
  });

  it('draws a block selected whole as one square with one outline', () => {
    const { quads, segments } = marks([VIEW], setOf(19, VIEW));
    const { west, south, east, north } = closeTo(boxOf(VIEW));

    expect(quads).toEqual([{ west, south, east, north, state: 1 }]);
    const corner = { state: 1, startsHere: true, endsHere: true };
    expect(segments).toEqual([
      { from: [west, north], to: [east, north], ...corner },
      { from: [west, south], to: [east, south], ...corner },
      { from: [west, north], to: [west, south], ...corner },
      { from: [east, north], to: [east, south], ...corner },
    ]);
  });

  it('gives each tile its own outline when the view draws single tiles, and draws a shared edge once', () => {
    const tiles = [inView(0, 0), inView(1, 0), inView(0, 1), inView(1, 1)];
    const { quads, segments } = marks(tiles, setOf(19, ...tiles));
    expect(quads).toEqual(tiles.map(tile => ({ ...closeTo(boxOf(tile)), state: 1 })));
    // Four squares have 16 edges, and share 4 of them.
    expect(segments).toHaveLength(12);
  });

  it('outlines the selected tiles of a block selected in part, around its holes too', () => {
    const selected = setOf(19, VIEW);
    selected.fill(inView(1, 2), false);
    const { quads, segments } = marks([VIEW], selected);

    const kept = Array.from({ length: 16 }, (_, i) => inView(i % 4, i >> 2)).filter((_, i) => i !== 9);
    expect(quads).toEqual(kept.map(tile => ({ ...closeTo(boxOf(tile)), state: 1 })));
    // Four edges along each side of the block, and the four around the hole.
    expect(segments).toHaveLength(20);
    const top = segments.slice(0, 4);
    for (const { from, to } of top) expect([from[1], to[1]]).toEqual([expect.closeTo(0, 2), expect.closeTo(0, 2)]);
    // Along a straight side only the first and the last end are corners.
    expect(top.map(({ startsHere, endsHere }) => [startsHere, endsHere])).toEqual([[true, false], [false, false], [false, false], [false, true]]);
    expect(segments.filter(({ startsHere, endsHere }) => startsHere && endsHere)).toHaveLength(4);
  });

  it('puts the pieces of one tile together when the view is closer than pickZoom', () => {
    const tile = inView(1, 3);
    const pieces = [[0, 0], [1, 0], [0, 1], [1, 1]].map(([x, y]) => ({ z: 20, x: tile.x * 2 + x!, y: tile.y * 2 + y! }));
    const { quads, segments } = marks(pieces, setOf(19, tile));
    const origin = originOf(tile, CRS);
    const { west, south, east, north } = boxOf(tile, origin);

    expect(quads).toEqual(pieces.map(piece => ({ ...closeTo(boxOf(piece, origin)), state: 1 })));
    // Two along each side of the tile, and none between its pieces.
    expect(segments).toHaveLength(8);
    for (const { from, to, startsHere, endsHere } of segments) {
      const liesOn = (axis: 0 | 1, side: number): boolean => Math.abs(from[axis] - side) < 0.01 && Math.abs(to[axis] - side) < 0.01;
      expect(liesOn(0, west) || liesOn(0, east) || liesOn(1, south) || liesOn(1, north)).toBe(true);
      // Half of a side ends in a corner of the tile, and goes on in the other half.
      expect(startsHere).not.toBe(endsHere);
    }
  });

  it('draws the hovered tiles after the selected ones, so they lie on top', () => {
    const { quads, segments } = marks([VIEW], setOf(19, inView(3, 3)), setOf(19, inView(0, 0)));
    expect(quads.map(({ state }) => state)).toEqual([1, 2]);
    expect(segments.map(({ state }) => state)).toEqual([1, 1, 1, 1, 2, 2, 2, 2]);
  });

  it('gives a tile that is selected and hovered the hover color alone, and keeps the outline of the selection', () => {
    const all = Array.from({ length: 16 }, (_, i) => inView(i % 4, i >> 2));
    const one = marks([VIEW], setOf(19, VIEW), setOf(19, inView(1, 2)));
    expect(one.quads).toEqual([
      ...all.filter((_, i) => i !== 9).map(tile => ({ ...closeTo(boxOf(tile)), state: 1 })),
      { ...closeTo(boxOf(inView(1, 2))), state: 2 },
    ]);
    // Four segments along each side of the block, and four around the hovered tile.
    expect(one.segments.map(({ state }) => state)).toEqual([...Array(16).fill(1), ...Array(4).fill(2)]);

    const block = marks([VIEW], setOf(19, inView(0, 0)), setOf(19, VIEW));
    expect(block.quads).toEqual([{ ...closeTo(boxOf(VIEW)), state: 2 }]);
    expect(block.segments.map(({ state }) => state)).toEqual([1, 1, 1, 1, 2, 2, 2, 2]);
  });

  it('follows the picture of the tile where the projection bends it', () => {
    const crs = 'EPSG:32616';
    const tile = { z: 8, x: 65, y: 95 };
    const { quads, segments } = marks([tile], setOf(12, tile), new TileSet(12), crs);
    expect(quads.length).toBeGreaterThan(1);
    expect(segments.length).toBeGreaterThan(4);

    const { west, south, east, north } = tileLonLatBounds(tile);
    const origin = originOf(tile, crs);
    const corners = [[west, north], [east, north], [west, south], [east, south]].map(([lon, lat]) => {
      const [x, y] = lonLatToCrs(crs, lon!, lat!);
      return [x! - origin[0], y! - origin[1]] as const;
    });
    // The outline turns at the four corners of the tile, where two sides meet, and nowhere else.
    const turns = segments.flatMap(({ from, to, startsHere, endsHere }) => [...(startsHere ? [from] : []), ...(endsHere ? [to] : [])]);
    expect(turns).toHaveLength(8);
    for (const [x, y] of corners) expect(turns.filter(turn => Math.hypot(turn[0] - x, turn[1] - y) < 0.1)).toHaveLength(2);
  });

  it('shows a tile too small for the view in one of 32 by 32 cells', () => {
    const view = { z: 10, x: VIEW.x >> 7, y: VIEW.y >> 7 };
    const { quads, segments } = marks([view], setOf(19, inView(2, 1)));
    const { west, east } = boxOf(view);
    expect(quads).toHaveLength(1);
    expect(quads[0]!.east - quads[0]!.west).toBeCloseTo((east - west) / 32, 1);
    expect(segments).toHaveLength(4);
  });
});
