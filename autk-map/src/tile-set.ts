/** Compact spatial selections on the Web Mercator XYZ grid. */
import { isValidTile, tilesPerAxis, type TileIndex } from './tile-index';

/** A ten-level block is the largest selection accepted by a layer. */
export const MAX_SELECTED_TILES = 4 ** 10;

/** Immutable snapshot. Iteration is lazy, including for a single large block. */
export interface TileSelection {
    /** Zoom of the individual selected tiles. */
    readonly zoom: number;
    /** Number of individual selected tiles. */
    readonly size: number;
    /** Whether an exact address at this zoom is included. */
    has(tile: TileIndex): boolean;
    /** Non-overlapping XYZ blocks. Each includes all descendants at the selection zoom. */
    blocks(): IterableIterator<TileIndex>;
    /** Individual XYZ addresses at the selection zoom. */
    tiles(): IterableIterator<TileIndex>;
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
        return partAt(this._root, tile);
    }

    /** Compare canonical trees without expanding their blocks. */
    equals(other: TileSet): boolean {
        return this.zoom === other.zoom && this.size === other.size && samePart(this._root, other._root);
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

    /** Edits copy only the path to the changed block, so previous roots stay valid. */
    snapshot(): TileSelection {
        const { zoom, size } = this;
        const root = this._root;
        return Object.freeze({
            zoom, size,
            has: (tile: TileIndex) => tile.z === zoom && isValidTile(tile) && partAt(root, tile) === true,
            blocks: () => blocks(root, 0, 0, 0),
            *tiles() {
                for (const block of blocks(root, 0, 0, 0)) {
                    const side = tilesPerAxis(zoom - block.z);
                    for (let y = block.y * side; y < (block.y + 1) * side; y++) {
                        for (let x = block.x * side; x < (block.x + 1) * side; x++) yield { z: zoom, x, y };
                    }
                }
            },
        });
    }
}

function samePart(a: TilePart, b: TilePart): boolean {
    return a === b || (typeof a !== 'boolean' && typeof b !== 'boolean' && a.every((part, i) => samePart(part, b[i]!)));
}

function partAt(root: TilePart, tile: TileIndex): TilePart {
    let part = root;
    for (let level = tile.z - 1; level >= 0 && typeof part !== 'boolean'; level--) part = part[quarterOf(tile, level)]!;
    return part;
}

function* blocks(part: TilePart, z: number, x: number, y: number): IterableIterator<TileIndex> {
    if (typeof part === 'boolean') {
        if (part) yield { z, x, y };
        return;
    }
    for (let i = 0; i < 4; i++) yield* blocks(part[i]!, z + 1, 2 * x + i % 2, 2 * y + (i >> 1));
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
    const quarters: TilePart = typeof part === 'boolean' ? [part, part, part, part] : [...part];
    const at = quarterOf(tile, levels - 1);
    quarters[at] = put(quarters[at]!, tile, levels - 1, included);
    return quarters[at] === included && quarters.every(quarter => quarter === included) ? included : quarters;
}
