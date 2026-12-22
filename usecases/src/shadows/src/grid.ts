import { createCoordinateTransform, DEFAULT_WORKSPACE_CRS } from '@urban-toolkit/autk-core';
import type { ShadowVector } from './geometry';
import { CHICAGO_SHADOW_CRS } from './geometry';
import { solarPosition } from './solar';

const CHICAGO_CENTER: [number, number] = [-87.6298, 41.8819];
const toMap = createCoordinateTransform('EPSG:4326', DEFAULT_WORKSPACE_CRS);
const toMetric = createCoordinateTransform(DEFAULT_WORKSPACE_CRS, CHICAGO_SHADOW_CRS);
const geoToMetric = createCoordinateTransform('EPSG:4326', CHICAGO_SHADOW_CRS);
const [centerX, centerY] = toMap(CHICAGO_CENTER);
/** A small fixed World Mercator window near the center of Chicago's Loop. */
export const PREVIEW_BOUNDS: [number, number, number, number] = [
    centerX - 150,
    centerY - 150,
    centerX + 150,
    centerY + 150,
];
export const PREVIEW_SIZE = 64;

export function buildPreviewGrid(
    origin: [number, number],
    bounds: [number, number, number, number] = PREVIEW_BOUNDS,
    size = PREVIEW_SIZE,
    metricCrs = CHICAGO_SHADOW_CRS,
): { bbox: typeof PREVIEW_BOUNDS; receivers: ShadowVector[] } {
    const transform =
        metricCrs === CHICAGO_SHADOW_CRS ? toMetric : createCoordinateTransform(DEFAULT_WORKSPACE_CRS, metricCrs);
    const [west, south, east, north] = bounds;
    const receivers: ShadowVector[] = [];
    // Raster UVs use the first row at the southern edge of the map quad.
    for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
            const [mx, my] = transform([
                west + ((x + 0.5) * (east - west)) / size,
                south + ((y + 0.5) * (north - south)) / size,
            ]);
            receivers.push([mx - origin[0], my - origin[1], 0]);
        }
    }
    return { bbox: bounds, receivers };
}

/** Rotate true-north azimuth into the local UTM grid, accounting for meridian convergence. */
export function gridSunDirection(
    timestamp: string,
    center: [number, number] = CHICAGO_CENTER,
    metricCrs = CHICAGO_SHADOW_CRS,
): ShadowVector {
    const { elevationDegrees, azimuthDegrees } = solarPosition(timestamp, center[1], center[0]);
    const transform =
        metricCrs === CHICAGO_SHADOW_CRS ? geoToMetric : createCoordinateTransform('EPSG:4326', metricCrs);
    const [x, y] = transform(center);
    const [nx, ny] = transform([center[0], center[1] + 0.00001]);
    const northAngle = Math.atan2(nx - x, ny - y);
    const azimuth = (azimuthDegrees * Math.PI) / 180 + northAngle;
    const altitude = (elevationDegrees * Math.PI) / 180;
    return [Math.sin(azimuth) * Math.cos(altitude), Math.cos(azimuth) * Math.cos(altitude), Math.sin(altitude)];
}
