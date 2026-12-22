/**
 * @module AutkMapTileSource
 * Description, validation and URL building for web map tile sources.
 *
 * A source is a URL template plus the facts a tile layer needs to use it:
 * zoom limits, tile size, subdomains and the attribution it must show. The
 * template uses `{z}`, `{x}` and `{y}`, plus optionally `{s}` for a subdomain
 * and `{reverseY}` for TMS-style sources that count rows from the south. It can
 * also name the tile by its edges, `{bbox-epsg-3857}`, alone or beside these
 * numbers, for servers that are asked for a box, such as WMS servers and ArcGIS
 * image services.
 */

import { normalizeAttribution } from './attribution';
import type { TileAttribution, TileCredit } from './attribution';
import type { TileIndex } from './tile-index';
import type { TileTheme } from './tile-theme';
import { MAX_TILE_ZOOM, isValidTile, tileMercatorBounds, tilesPerAxis } from './tile-index';

/** A web map tile source as written by an application. */
export interface TileSource {
    /**
     * URL with `{z}`, `{x}` and `{y}` (or `{reverseY}`) placeholders, and
     * optionally `{s}` for a subdomain.
     *
     * `{bbox-epsg-3857}` names the tile by its edges, instead of these numbers
     * or beside them. It becomes the west, south, east and north edges in
     * EPSG:3857 meters, separated by commas. Use it for servers that are asked
     * for a box, such as WMS servers and ArcGIS image services, and ask them for
     * an image of `tileSize` by `tileSize` pixels.
     */
    urlTemplate: string;
    /** Client-side image treatment. Changes colors and contrast; retains baked-in labels and geometry. */
    theme?: TileTheme;
    /**
     * Credit shown on the map. Required: providers' terms ask for it. Give a
     * string, a `{ text, url }` entry that links to the provider's page, or a
     * list of either. Links must be `http` or `https` URLs.
     */
    attribution: TileAttribution;
    /** Smallest zoom level the source serves. Defaults to 0. */
    minZoom?: number;
    /** Largest zoom level the source serves. Defaults to 19. */
    maxZoom?: number;
    /** Tile edge in pixels. Defaults to 256. */
    tileSize?: number;
    /**
     * Subdomains substituted for `{s}`, as a string of one-letter names or an
     * array. Required when the template uses `{s}`.
     */
    subdomains?: string | readonly string[];
}

/** A {@link TileSource} with defaults applied and validated. */
export interface ResolvedTileSource {
    readonly urlTemplate: string;
    readonly theme?: TileTheme;
    readonly attribution: readonly TileCredit[];
    readonly minZoom: number;
    readonly maxZoom: number;
    readonly tileSize: number;
    readonly subdomains: readonly string[];
}

const DEFAULT_MIN_ZOOM = 0;
const DEFAULT_MAX_ZOOM = 19;
const DEFAULT_TILE_SIZE = 256;
const PLACEHOLDER_PATTERN = /\{([^{}]*)\}/g;
const KNOWN_PLACEHOLDERS = new Set(['z', 'x', 'y', 's', 'reverseY', 'bbox-epsg-3857']);

/**
 * Applies defaults to a tile source and checks it.
 *
 * @param source - Source as written by the application.
 * @returns The resolved source.
 * @throws If the template has unknown or missing placeholders, a zoom limit or
 *   the tile size is invalid, the attribution is empty or links to something
 *   other than an `http(s)` URL, or `{s}` is used without subdomains.
 * @example
 * const resolved = resolveTileSource({
 *     urlTemplate: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
 *     attribution: '© OpenStreetMap contributors',
 * });
 */
export function resolveTileSource(source: TileSource): ResolvedTileSource {
    const { urlTemplate, theme } = source;
    if (theme !== undefined && !['original', 'light', 'dark'].includes(theme)) {
        throw new Error('Tile theme must be original, light, or dark.');
    }
    if (typeof urlTemplate !== 'string' || urlTemplate.length === 0) {
        throw new Error('Tile source needs a urlTemplate.');
    }
    if (!/^(?:https?:\/\/|\/(?!\/))/i.test(urlTemplate)) {
        throw new Error('Tile source urlTemplate must use http://, https://, or a root-relative path.');
    }

    const placeholders = new Set<string>();
    for (const match of urlTemplate.matchAll(PLACEHOLDER_PATTERN)) {
        const name = match[1] as string;
        if (!KNOWN_PLACEHOLDERS.has(name)) {
            throw new Error(`Tile source urlTemplate has unknown placeholder {${name}}. Supported: {z}, {x}, {y}, {reverseY}, {s}, {bbox-epsg-3857}.`);
        }
        placeholders.add(name);
    }
    // The edges name a tile on their own, so a template with them can do without the numbers.
    const hasEdges = placeholders.has('bbox-epsg-3857');
    if (!hasEdges && (!placeholders.has('z') || !placeholders.has('x'))) {
        throw new Error('Tile source urlTemplate must contain {z} and {x}.');
    }
    if (!hasEdges && !placeholders.has('y') && !placeholders.has('reverseY')) {
        throw new Error('Tile source urlTemplate must contain {y} or {reverseY}.');
    }
    if (placeholders.has('y') && placeholders.has('reverseY')) {
        throw new Error('Tile source urlTemplate cannot contain both {y} and {reverseY}.');
    }

    const attribution = normalizeAttribution(source.attribution);

    const minZoom = source.minZoom ?? DEFAULT_MIN_ZOOM;
    const maxZoom = source.maxZoom ?? DEFAULT_MAX_ZOOM;
    for (const [name, value] of [['minZoom', minZoom], ['maxZoom', maxZoom]] as const) {
        if (!Number.isInteger(value) || value < 0 || value > MAX_TILE_ZOOM) {
            throw new Error(`Tile source ${name} must be an integer from 0 to ${MAX_TILE_ZOOM}.`);
        }
    }
    if (minZoom > maxZoom) {
        throw new Error('Tile source minZoom cannot be greater than maxZoom.');
    }

    const tileSize = source.tileSize ?? DEFAULT_TILE_SIZE;
    if (!Number.isInteger(tileSize) || tileSize <= 0) {
        throw new Error('Tile source tileSize must be a positive integer.');
    }

    const subdomains = typeof source.subdomains === 'string'
        ? Array.from(source.subdomains)
        : [...(source.subdomains ?? [])];
    if (placeholders.has('s') && subdomains.length === 0) {
        throw new Error('Tile source urlTemplate uses {s} but no subdomains were given.');
    }
    for (const subdomain of subdomains) {
        if (typeof subdomain !== 'string' || subdomain.length === 0 || /[/?#@:\\\s]/.test(subdomain)) {
            throw new Error(`Invalid tile subdomain "${String(subdomain)}": must not contain URL delimiters or whitespace.`);
        }
    }

    return { urlTemplate, attribution, minZoom, maxZoom, tileSize, subdomains, ...(theme !== undefined ? { theme } : {}) };
}

/**
 * Builds the URL of one tile.
 *
 * The subdomain is chosen from the tile address, so a tile always comes from
 * the same host and the browser HTTP cache keeps working.
 *
 * @param source - Resolved source.
 * @param tile - Tile address.
 * @returns The tile URL.
 * @throws If the tile address is outside the grid.
 */
export function expandTileUrl(source: ResolvedTileSource, tile: TileIndex): string {
    if (!isValidTile(tile)) {
        throw new Error(`Invalid tile ${tile.z}/${tile.x}/${tile.y}.`);
    }
    const subdomain = source.subdomains.length > 0
        ? source.subdomains[(tile.x + tile.y) % source.subdomains.length] as string
        : '';
    const { minX, minY, maxX, maxY } = tileMercatorBounds(tile);
    const values: Record<string, string> = {
        z: String(tile.z),
        x: String(tile.x),
        y: String(tile.y),
        reverseY: String(tilesPerAxis(tile.z) - 1 - tile.y),
        s: subdomain,
        'bbox-epsg-3857': `${minX},${minY},${maxX},${maxY}`,
    };
    return source.urlTemplate.replace(PLACEHOLDER_PATTERN, (_, name: string) => values[name] as string);
}

/**
 * Identifier of a source, used in cache keys.
 *
 * Two sources with the same template, tile size, and image theme share tiles.
 *
 * @param source - Resolved source.
 * @returns A short string.
 */
export function tileSourceId(source: ResolvedTileSource): string {
    return `${source.urlTemplate}@${source.tileSize}${source.theme && source.theme !== 'original' ? `:${source.theme}` : ''}`;
}

/** Where OpenStreetMap asks credits to link, for access to its licence and origin information. */
const OSM_COPYRIGHT_URL = 'https://www.openstreetmap.org/copyright';

const OSM_SOURCE = {
    urlTemplate: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
    attribution: { text: '© OpenStreetMap', url: OSM_COPYRIGHT_URL },
    maxZoom: 19,
} as const;

/**
 * Ready-made tile sources.
 *
 * These are conveniences, not licences. Each provider sets its own terms, and
 * the attribution must stay visible.
 *
 * - `esriWorldImagery`: Esri World Imagery satellite and aerial imagery.
 *   Provider access and usage terms apply.
 * - `esriWorldLightGray`: Esri World Light Gray Canvas raster basemap.
 * - `openStreetMap`: the public OpenStreetMap tile server. Its usage policy
 *   forbids heavy use and bulk downloading; use a suitable hosted provider
 *   or your own server for heavier traffic.
 * - `osmLight`, `osmDark`: the same OSM raster tiles with muted
 *   client-side color treatments. Labels and geometry remain in the image.
 */
export const TILE_SOURCES = {
    esriWorldImagery: {
        urlTemplate: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
        attribution: 'Esri, Vantor, Earthstar Geographics, GIS User Community',
        maxZoom: 19,
    },
    esriWorldLightGray: {
        urlTemplate: 'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Base/MapServer/tile/{z}/{y}/{x}',
        attribution: 'Tiles: Esri, HERE, Garmin, OpenStreetMap contributors, and the GIS User Community',
        maxZoom: 16,
    },
    openStreetMap: OSM_SOURCE,
    osmLight: { ...OSM_SOURCE, theme: 'light' },
    osmDark: { ...OSM_SOURCE, theme: 'dark' },
} as const satisfies Record<string, TileSource>;

/** Open styles supported by Esri's authenticated Static Basemap Tiles service. */
export const ESRI_OPEN_BASEMAP_STYLES = Object.freeze([
    'navigation', 'navigation-dark', 'light-gray', 'dark-gray',
] as const);

export type EsriOpenBasemapStyle = (typeof ESRI_OPEN_BASEMAP_STYLES)[number];

/**
 * Create an Esri Open Basemap source with a caller-provided ArcGIS Location Platform
 * API key or short-lived token authorized for Static Basemap Tiles.
 */
export function esriOpenBasemap(style: EsriOpenBasemapStyle, token: string): TileSource {
    if (!ESRI_OPEN_BASEMAP_STYLES.includes(style)) {
        throw new RangeError('Unsupported Esri Open Basemap style.');
    }
    if (typeof token !== 'string' || !token.trim()) {
        throw new Error('An ArcGIS Static Basemap Tiles token is required.');
    }
    const query = new URLSearchParams({ token: token.trim() });
    return {
        urlTemplate: 'https://static-map-tiles-api.arcgis.com/arcgis/rest/services/static-basemap-tiles-service/v1'
            + `/open/${style}/static/tile/{z}/{y}/{x}?${query}`,
        attribution: [
            { text: 'Map data © OpenStreetMap contributors', url: OSM_COPYRIGHT_URL },
            'Microsoft, Esri Community Maps contributors, Map layer by Esri',
        ],
        tileSize: 512,
        maxZoom: 22,
    };
}
