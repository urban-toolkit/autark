import type { SetViewParams } from './api';
import { type Camera, EARTH_RADIUS, WEB_MERCATOR_MAX_LAT, crsScaleAt, crsToLonLat, lonLatToCrs } from '@urban-toolkit/autk-core';
import { MAX_TILE_ZOOM } from './tile-index';

/** Width of the world, in projected units, at the scale of a point. */
function worldWidthAt(crs: string, point: readonly [number, number]): number {
    return crs === 'EPSG:4326' ? 360 : 2 * Math.PI * EARTH_RADIUS
        * (crs === 'EPSG:3395' || crs === 'EPSG:3857' ? 1 : crsScaleAt(crs, point).x);
}

export function validateTileView(center: SetViewParams['center'], zoom: number): void {
    if (!center || !Number.isFinite(center.longitude) || !Number.isFinite(center.latitude)
        || Math.abs(center.longitude) > 180 || Math.abs(center.latitude) > WEB_MERCATOR_MAX_LAT) {
        throw new Error('View center requires finite longitude in [-180, 180] and latitude within the Web Mercator limits.');
    }
    if (!Number.isFinite(zoom) || zoom < 0 || zoom > MAX_TILE_ZOOM) {
        throw new Error(`View zoom must be between 0 and ${MAX_TILE_ZOOM}.`);
    }
}

/** Invert the view distance, allowing for float32 camera rounding at the zoom limits. */
export function zoomAtDistance(
    crs: string, point: readonly [number, number], distance: number, cssHeight: number, fovy: number, tileSize: number,
): number {
    const zoom = Math.log2(worldWidthAt(crs, point) * cssHeight / (2 * Math.tan(fovy / 2) * tileSize * distance));
    if (Math.abs(zoom) < 1e-6) return 0;
    if (Math.abs(zoom - MAX_TILE_ZOOM) < 1e-6) return MAX_TILE_ZOOM;
    return zoom;
}

/** Convert a named geographic center and Web Mercator zoom into a projected perspective view. */
export function initialTileView(
    center: SetViewParams['center'], zoom: number, crs: string,
    cssHeight: number, fovy: number, tileSize: number,
) {
    validateTileView(center, zoom);
    if (!(cssHeight > 0) || !Number.isFinite(cssHeight)) throw new Error('View requires a nonempty viewport.');
    const point = lonLatToCrs(crs, center.longitude, center.latitude);
    const unitsPerPixel = worldWidthAt(crs, point) / (tileSize * 2 ** zoom);
    const distance = unitsPerPixel * cssHeight / (2 * Math.tan(fovy / 2));
    return { point, distance, near: Math.min(1, distance / 1000), far: Math.max(500000, distance * 2) };
}

/**
 * The point where the view ray through a point of the canvas meets the ground plane (elevation 0).
 *
 * @param camera - Camera of the view.
 * @param x - Normalized screen X, from 0 at the left to 1 at the right.
 * @param y - Normalized screen Y, from 0 at the bottom to 1 at the top.
 * @returns `[x, y]` from the map origin, or `null` where the ray misses the ground: above the horizon of a tilted view,
 *   or past the far plane.
 */
export function groundPoint(camera: Camera, x: number, y: number): [number, number] | null {
    const direction = camera.getWorldRayDirection(x, y);
    // A ray that does not point down never meets the ground; getGroundPoint would return a capped point instead.
    if (!(direction[2] < -1e-6)) return null;
    if (camera.getProjection() === 'perspective') {
        // The far plane is a depth along the view direction, and a ray toward a corner is longer than the depth it reaches.
        const forward = camera.getWorldRayDirection(0.5, 0.5);
        const depthPerUnit = direction[0] * forward[0] + direction[1] * forward[1] + direction[2] * forward[2];
        if (-camera.getEye()[2] / direction[2] * depthPerUnit > camera.getFar()) return null;
    }
    return camera.getGroundPoint(x, y, Number.MAX_VALUE);
}

/** The longitude and latitude of a point from the map origin, or `null` outside the projection's domain. */
export function localToLonLat([x, y]: readonly [number, number], origin: readonly number[], crs: string): [number, number] | null {
    try {
        const lonLat = crsToLonLat(crs, x + origin[0]!, y + origin[1]!);
        return lonLat.every(Number.isFinite) ? lonLat : null;
    } catch {
        return null;
    }
}

/**
 * The longitude and latitude of {@link groundPoint}.
 *
 * @param camera - Camera of the view.
 * @param x - Normalized screen X, from 0 at the left to 1 at the right.
 * @param y - Normalized screen Y, from 0 at the bottom to 1 at the top.
 * @param origin - Map origin, in the units of `crs`.
 * @param crs - Map coordinate system.
 * @returns `[longitude, latitude]` in degrees, or `null` where the ray misses the ground or the projection's domain.
 */
export function groundLonLat(
    camera: Camera, x: number, y: number, origin: readonly number[], crs: string,
): [number, number] | null {
    const point = groundPoint(camera, x, y);
    return point && localToLonLat(point, origin, crs);
}
