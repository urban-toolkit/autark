/**
 * @module AutkMapTileMarks
 * Geometry of the selected and hovered tiles of one frame.
 *
 * The marks follow the tiles the view draws, so they have a limit however many
 * tiles are selected. A tile of the view that is selected whole is one square
 * with one outline: from farther out that is a block of tiles, and from close
 * up, where the view draws the tiles of `pickZoom`, a single one. A tile
 * selected in part is split into cells, at most 32 along a side, and outlined
 * around the selected ones. Positions come from the grid the tile's image is
 * drawn on, so a mark and the image under it line up in every projection. The
 * module has no WebGPU code.
 */

import { ancestorTile } from './tile-index';
import type { TileIndex } from './tile-index';
import { buildTileGrid } from './tile-geometry';
import type { TileGrid } from './tile-geometry';
import type { TilePart, TileSet } from './tile-set';

/** Numbers per quad in {@link TileMarks.fills}. */
export const FILL_NUMBERS = 9;

/** Numbers per segment in {@link TileMarks.outlines}. */
export const OUTLINE_NUMBERS = 7;

/** Cells along a side of a tile that is selected in part, at most: finer ones would be narrower than their outline. */
const MAX_CELLS = 32;

/** Marks of a frame, packed in drawing order: selected tiles, then hovered ones over them. */
export interface TileMarks {
    /** Quads: `[x, y]` of the north-west, north-east, south-west and south-east corners, then 1 for selected or 2 for hovered. */
    fills: Float32Array;
    /**
     * Outline segments: `[x, y]` of both ends, 1 for selected or 2 for hovered, then 1 for each end where the
     * outline turns or stops, and 0 where the next segment goes on in the same line.
     */
    outlines: Float32Array;
}

/**
 * Builds the marks of a frame.
 *
 * @param tiles - Tiles the view draws, without overlaps.
 * @param selected - Selected tiles.
 * @param hovered - Hovered tiles, drawn over the selected ones and in place of their fill.
 * @param crs - Coordinate system of the map.
 * @param origin - Map origin in that system, which positions are relative to.
 * @returns The quads and outline segments to draw.
 */
export function buildTileMarks(
    tiles: readonly TileIndex[],
    selected: TileSet,
    hovered: TileSet,
    crs: string,
    origin: readonly [number, number],
): TileMarks {
    const fills: number[] = [];
    const outlines: number[] = [];
    for (const [set, state] of [[selected, 1], [hovered, 2]] as const) {
        // Neighbors share an edge, which is drawn once.
        const borders = new Set<string>();
        for (const tile of tiles) {
            const levelsBelow = Math.max(tile.z - set.zoom, 0);
            const held = ancestorTile(tile, levelsBelow)!;
            const part = set.part(held);
            if (part === false) continue;
            // Where a selected tile is hovered, the hover color takes its place, and only the outline tells that it is selected.
            const covered = set === selected && hovered.part(held);
            markTile(tile, levelsBelow, part, covered, 2 ** Math.max(set.zoom - tile.z, 0), buildTileGrid(tile, crs, origin), state, borders, fills, outlines);
        }
    }
    return { fills: new Float32Array(fills), outlines: new Float32Array(outlines) };
}

/** Adds the quads and outline of one tile of the view, which is marked whole or in part. What is `covered` gets no quads. */
function markTile(
    tile: TileIndex, levelsBelow: number, part: TilePart, covered: TilePart, tilesAcross: number, grid: TileGrid, state: number,
    borders: Set<string>, fills: number[], outlines: number[],
): void {
    const cells = part === true && typeof covered === 'boolean' ? 1 : Math.min(tilesAcross, MAX_CELLS);
    const marked = markedCells(part, cells);
    const hidden = markedCells(covered, cells);
    // The mark bends where the tile's image does, and has a corner at every cell.
    const gridColumns = grid.positions.length / 2 / (grid.rows + 1) - 1;
    const rows = Math.max(cells, grid.rows);
    const columns = Math.max(cells, gridColumns);
    const points = refineGrid(grid, gridColumns, rows, columns);
    const pointAt = (row: number, column: number): number => (row * (columns + 1) + column) * 2;

    // A view closer than the selected tiles draws each of them in pieces, with no outline between the pieces.
    const pieces = 2 ** levelsBelow;
    const goesOn = {
        north: tile.y % pieces !== 0, south: (tile.y + 1) % pieces !== 0,
        west: tile.x % pieces !== 0, east: (tile.x + 1) % pieces !== 0,
    };
    const cellAt = (row: number, column: number): number => Math.floor(row * cells / rows) * cells + Math.floor(column * cells / columns);
    const isMarked = (row: number, column: number): boolean => {
        if (row < 0) return goesOn.north;
        if (row >= rows) return goesOn.south;
        if (column < 0) return goesOn.west;
        if (column >= columns) return goesOn.east;
        return marked[cellAt(row, column)] === 1;
    };

    for (let row = 0; row < rows; row++) {
        for (let column = 0; column < columns; column++) {
            if (!isMarked(row, column) || hidden[cellAt(row, column)] === 1) continue;
            for (const at of [pointAt(row, column), pointAt(row, column + 1), pointAt(row + 1, column), pointAt(row + 1, column + 1)]) {
                fills.push(points[at]!, points[at + 1]!);
            }
            fills.push(state);
        }
    }

    const addOutline = (from: number, to: number, onBorder: boolean, startsHere: boolean, endsHere: boolean): void => {
        const ends = [points[from]!, points[from + 1]!, points[to]!, points[to + 1]!];
        if (onBorder) {
            const key = ends.join();
            if (borders.has(key)) return;
            borders.add(key);
        }
        outlines.push(...ends, state, startsHere ? 1 : 0, endsHere ? 1 : 0);
    };
    // The outline runs between a marked cell and one that is not: along each row's north edge, then each column's west edge.
    const crosses = (row: number, column: number): boolean => isMarked(row - 1, column) !== isMarked(row, column);
    for (let row = 0; row <= rows; row++) {
        for (let column = 0; column < columns; column++) {
            if (!crosses(row, column)) continue;
            addOutline(pointAt(row, column), pointAt(row, column + 1), row === 0 || row === rows,
                column === 0 ? !goesOn.west : !crosses(row, column - 1), column === columns - 1 ? !goesOn.east : !crosses(row, column + 1));
        }
    }
    const descends = (row: number, column: number): boolean => isMarked(row, column - 1) !== isMarked(row, column);
    for (let column = 0; column <= columns; column++) {
        for (let row = 0; row < rows; row++) {
            if (!descends(row, column)) continue;
            addOutline(pointAt(row, column), pointAt(row + 1, column), column === 0 || column === columns,
                row === 0 ? !goesOn.north : !descends(row - 1, column), row === rows - 1 ? !goesOn.south : !descends(row + 1, column));
        }
    }
}

/** Which cells of a tile hold a selected tile, row by row: 1 when they do. */
function markedCells(part: TilePart, cells: number): Uint8Array {
    const marked = new Uint8Array(cells * cells);
    const mark = (inner: TilePart, row: number, column: number, side: number): void => {
        if (typeof inner !== 'boolean' && side > 1) {
            const half = side / 2;
            inner.forEach((quarter, at) => mark(quarter, row + (at >> 1) * half, column + at % 2 * half, half));
        } else if (inner !== false) {
            for (let r = row; r < row + side; r++) marked.fill(1, r * cells + column, r * cells + column + side);
        }
    };
    mark(part, 0, 0, cells);
    return marked;
}

/** The points of a tile's grid split into more rows and columns, along the straight lines between its own points. */
function refineGrid(grid: TileGrid, gridColumns: number, rows: number, columns: number): Float32Array {
    if (rows === grid.rows && columns === gridColumns) return grid.positions;
    const points = new Float32Array((rows + 1) * (columns + 1) * 2);
    for (let row = 0; row <= rows; row++) {
        const v = row * grid.rows / rows;
        const top = Math.min(Math.floor(v), grid.rows - 1);
        for (let column = 0; column <= columns; column++) {
            const u = column * gridColumns / columns;
            const left = Math.min(Math.floor(u), gridColumns - 1);
            for (const axis of [0, 1]) {
                const northWest = (top * (gridColumns + 1) + left) * 2 + axis;
                const southWest = northWest + (gridColumns + 1) * 2;
                const north = grid.positions[northWest]! * (left + 1 - u) + grid.positions[northWest + 2]! * (u - left);
                const south = grid.positions[southWest]! * (left + 1 - u) + grid.positions[southWest + 2]! * (u - left);
                points[(row * (columns + 1) + column) * 2 + axis] = north * (top + 1 - v) + south * (v - top);
            }
        }
    }
    return points;
}
