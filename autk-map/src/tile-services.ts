/** Tile source factories for services that render an image for a bounding box. */
import { crsMetresPerUnit } from '@urban-toolkit/autk-core';
import { DEFAULT_TILE_SIZE, validateImageCrs, type TileSource } from './tile-source';

interface ServiceOptions extends Pick<TileSource, 'attribution' | 'minZoom' | 'maxZoom' | 'tileSize' | 'theme'> {
    /** Service endpoint, optionally including provider parameters such as a token. */
    url: string;
}

/** Options for a WMS GetMap request. */
export interface WmsOptions extends ServiceOptions {
    /** Layer names in drawing order. */
    layers: readonly string[];
    /** One style per layer. An empty string selects the default style. */
    styles?: readonly string[];
    /** Defaults to WMS 1.3.0. */
    version?: '1.3.0' | '1.1.1';
    /** Image format. Defaults to image/png. */
    format?: string;
    /** Request a transparent background by default. */
    transparent?: boolean;
    /** EPSG code advertised by all selected layers. Defaults to EPSG:3857. */
    crs?: string;
    /** Override the inferred WMS 1.3.0 axis order for a particular CRS. */
    bboxOrder?: 'xy' | 'yx';
}

/** Options for ArcGIS ImageServer/exportImage. */
export interface ArcgisImageOptions extends ServiceOptions {
    /** Image format. Defaults to jpgpng. */
    format?: string;
    /** Request and return the image in this CRS. Defaults to EPSG:3857. */
    crs?: string;
}

/** Options for ArcGIS MapServer/export. */
export interface ArcgisMapOptions extends ServiceOptions {
    /** Image format. Defaults to png. */
    format?: string;
    /** Request a transparent background by default. */
    transparent?: boolean;
}

// Keep user-supplied query values encoded. Only insert literal template tokens
// after serialization, so a layer name or token cannot introduce placeholders.
function template(url: string, operation: string, params: Record<string, string>, bbox: string): string {
    if (!/^(?:https?:\/\/|\/(?!\/))/i.test(url) || url.includes('#')) {
        throw new Error('Expected an HTTP(S) or root-relative service URL without a fragment.');
    }
    const split = url.indexOf('?');
    let path = split < 0 ? url : url.slice(0, split);
    const query = new URLSearchParams(split < 0 ? '' : url.slice(split + 1));
    const managed = new Set([...Object.keys(params), bbox].map(key => key.toLowerCase()));
    if (!operation) {
        managed.add('crs');
        managed.add('srs');
    } else {
        path = path.replace(/\/+$/, '');
        if (!path.toLowerCase().endsWith('/' + operation.toLowerCase())) path += '/' + operation;
    }
    for (const key of [...query.keys()]) if (managed.has(key.toLowerCase())) query.delete(key);
    for (const [key, value] of Object.entries(params)) query.set(key, value);
    return `${path}?${query}&${bbox}={bbox}`;
}

/** Build a WMS tile source from a GetMap endpoint and its published layer names. */
export function wms(options: WmsOptions): TileSource {
    const { url, layers, styles, version = '1.3.0', format = 'image/png', transparent = true,
        crs = 'EPSG:3857', bboxOrder, ...source } = options;
    if (version !== '1.3.0' && version !== '1.1.1') throw new Error('Expected WMS 1.3.0 or 1.1.1.');
    if (!Array.isArray(layers) || !layers.length || layers.some(name => typeof name !== 'string' || !name.trim() || name.includes(','))) {
        throw new Error('WMS requires one or more nonempty layer names without commas.');
    }
    if (styles !== undefined && (!Array.isArray(styles) || styles.length !== layers.length
        || styles.some(name => typeof name !== 'string' || name.includes(',')))) {
        throw new Error('WMS requires one style per layer.');
    }
    validateImageCrs(crs);
    const legacy = version === '1.1.1';
    const size = String(source.tileSize ?? DEFAULT_TILE_SIZE);
    const urlTemplate = template(url, '', {
        SERVICE: 'WMS', VERSION: version, REQUEST: 'GetMap', LAYERS: layers.join(','), STYLES: styles?.join(',') ?? '',
        [legacy ? 'SRS' : 'CRS']: crs, WIDTH: size, HEIGHT: size, FORMAT: format, TRANSPARENT: transparent ? 'TRUE' : 'FALSE',
    }, 'BBOX');
    return {
        ...source, urlTemplate, crs,
        bboxOrder: legacy ? 'xy' : bboxOrder ?? (crsMetresPerUnit(crs) === null ? 'yx' : 'xy'),
    };
}

function arcgis(options: ServiceOptions, operation: string, crs: string, params: Record<string, string>): TileSource {
    const { url, ...source } = options;
    validateImageCrs(crs);
    const wkid = crs.slice('EPSG:'.length);
    const size = source.tileSize ?? DEFAULT_TILE_SIZE;
    const urlTemplate = template(url, operation, {
        bboxSR: wkid, imageSR: wkid, size: `${size},${size}`, f: 'image', ...params,
    }, 'bbox');
    return { ...source, urlTemplate, crs };
}

/** Build an ArcGIS ImageServer tile source. Keep the requested extent even for nonsquare bounds. */
export function arcgisImage(options: ArcgisImageOptions): TileSource {
    const { format = 'jpgpng', crs = 'EPSG:3857', ...source } = options;
    return arcgis(source, 'exportImage', crs, { format, adjustAspectRatio: 'false' });
}

/** Build an ArcGIS MapServer tile source using square Web Mercator bounds. */
export function arcgisMap(options: ArcgisMapOptions): TileSource {
    const { format = 'png', transparent = true, ...source } = options;
    return arcgis(source, 'export', 'EPSG:3857', { format, transparent: String(transparent) });
}
