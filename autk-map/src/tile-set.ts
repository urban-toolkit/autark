/**
 * @module AutkMapTileSet
 * The tiles of one zoom level that are selected or hovered, and their numbers.
 *
 * A tile layer selects tiles of one zoom, its `pickZoom`, and events and calls
 * name each of them with one number. A pick from farther out takes a whole
 * block of them, up to a million, so the set keeps a block as one entry of a
 * quadtree and lists its numbers only when they are asked for.
 */

import type { AutkId } from '@urban-toolkit/autk-core';

import { isValidTile, tilesPerAxis } from './tile-index';
import type { TileIndex } from './tile-index';

/** Finest zoom whose tiles can be selected: the last one where every tile's number is a safe integer. */
export const MAX_PICK_ZOOM = 26;

/** Most tiles a layer selects at once: what a tile ten zoom levels above `pickZoom` holds. */
export const MAX_SELECTED_TILES = 4 ** 10;

/**
 * The number that stands for a tile in selections: its place in the grid of
 * its zoom, counted from 0 along each row, from the north-west corner.
 *
 * @param tile - Tile address, at a zoom from 0 to 26.
 * @returns `y * 2^z + x`.
 * @throws If the address is outside the grid or its zoom is finer than 26.
 * @example
 * map.setSelection('imagery', [tileToNumber({ z: 19, x: 154_400, y: 197_061 })]);
 */
export function tileToNumber(tile: TileIndex): AutkId {
    if (!isValidTile(tile) || tile.z > MAX_PICK_ZOOM) {
        throw new Error(`A tile number needs a tile inside the grid of a zoom from 0 to ${MAX_PICK_ZOOM}.`);
    }
    return (tile.y * tilesPerAxis(tile.z) + tile.x) as AutkId;
}

/**
 * The tile a number stands for: the inverse of {@link tileToNumber}.
 *
 * @param number - Tile number, as `MapEvent.CLICK` and `MapEvent.HOVER` give it.
 * @param zoom - Zoom the number belongs to: the layer's `pickZoom`.
 * @returns The tile's zoom, column and row.
 * @throws If the zoom is not an integer from 0 to 26, or has no tile with that number.
 * @example
 * map.events.on(MapEvent.CLICK, ({ layerId, selection }) => {
 *     if (layerId === 'imagery') console.log(selection.map(number => numberToTile(number, 19))); // [{ z, x, y }, ...]
 * });
 */
export function numberToTile(number: number, zoom: number): TileIndex {
    const side = tilesPerAxis(zoom);
    const tile = { z: zoom, x: number % side, y: Math.floor(number / side) };
    if (!isValidTile(tile) || zoom > MAX_PICK_ZOOM) throw new Error(`Zoom ${zoom} has no tile number ${number}.`);
    return tile;
}

/** What a set holds of a tile: all of it, nothing, or a part of each quarter (north-west, north-east, south-west, south-east). */
export type TilePart = boolean | [TilePart, TilePart, TilePart, TilePart];

/** A set of tiles of one zoom level. */
export class TileSet {
    private _root: TilePart = false;
    private _size = 0;

    /**
     * Creates an empty set.
     *
     * @param zoom - Zoom level of its tiles.
     */
    constructor(readonly zoom: number) {}

    /** Number of tiles in the set. */
    get size(): number { return this._size; }

    /**
     * What the set holds of a tile.
     *
     * @param tile - A tile no finer than the set's zoom.
     * @returns `true` for all the tiles inside it, `false` for none, or the parts of its quarters.
     */
    part(tile: TileIndex): TilePart {
        let part = this._root;
        for (let level = tile.z - 1; level >= 0 && typeof part !== 'boolean'; level--) part = part[quarterOf(tile, level)]!;
        return part;
    }

    /**
     * Whether the set holds all the tiles inside a tile, and no others.
     *
     * @param tile - A tile no finer than the set's zoom.
     */
    holdsOnly(tile: TileIndex): boolean {
        return this._size === 4 ** (this.zoom - tile.z) && this.part(tile) === true;
    }

    /**
     * How many tiles the set would have after {@link fill}.
     *
     * @param tile - A tile no finer than the set's zoom.
     * @param included - Whether its tiles would be in the set.
     * @returns The number of tiles.
     */
    sizeWith(tile: TileIndex, included: boolean): number {
        const levels = this.zoom - tile.z;
        return this._size - countTiles(this.part(tile), levels) + (included ? 4 ** levels : 0);
    }

    /**
     * Puts every tile inside a tile in the set, or takes them all out.
     *
     * @param tile - A tile no finer than the set's zoom.
     * @param included - Whether its tiles are in the set afterwards.
     */
    fill(tile: TileIndex, included: boolean): void {
        this._size = this.sizeWith(tile, included);
        this._root = put(this._root, tile, tile.z, included);
    }

    /** The numbers of the tiles in the set, block by block, each block row by row. See {@link tileToNumber}. */
    numbers(): AutkId[] {
        const numbers: AutkId[] = [];
        const list = (part: TilePart, z: number, x: number, y: number): void => {
            if (typeof part !== 'boolean') {
                part.forEach((quarter, at) => list(quarter, z + 1, 2 * x + at % 2, 2 * y + (at >> 1)));
            } else if (part) {
                const side = tilesPerAxis(this.zoom - z);
                for (let row = y * side; row < (y + 1) * side; row++) {
                    const first = row * tilesPerAxis(this.zoom) + x * side;
                    for (let column = 0; column < side; column++) numbers.push((first + column) as AutkId);
                }
            }
        };
        list(this._root, 0, 0, 0);
        return numbers;
    }
}

/** Which quarter of its ancestor holds a tile; `level` 0 is the tile's parent, 1 the tile above that. */
function quarterOf(tile: TileIndex, level: number): number {
    return ((tile.y >> level) & 1) * 2 + ((tile.x >> level) & 1);
}

function countTiles(part: TilePart, levels: number): number {
    if (typeof part === 'boolean') return part ? 4 ** levels : 0;
    return part.reduce<number>((sum, quarter) => sum + countTiles(quarter, levels - 1), 0);
}

/** Replaces the part of a tile `levels` below `part`, and merges four equal quarters back into one. */
function put(part: TilePart, tile: TileIndex, levels: number, included: boolean): TilePart {
    if (levels === 0 || part === included) return included;
    const quarters: TilePart = typeof part === 'boolean' ? [part, part, part, part] : part;
    const at = quarterOf(tile, levels - 1);
    quarters[at] = put(quarters[at]!, tile, levels - 1, included);
    return quarters[at] === included && quarters.every(quarter => quarter === included) ? included : quarters;
}
