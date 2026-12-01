import { describe, expect, it } from 'vitest';
import { crsScaleAt, crsToLonLat, lonLatToCrs, registerCrs, WEB_MERCATOR_MAX_LAT } from '../src/crs';

describe('CRS edge cases (R15)', () => {
    it('treats re-registering EPSG:3395 with its built-in definition as idempotent', () => {
        expect(() => registerCrs(
            'EPSG:3395',
            '+proj=merc +lon_0=0 +k=1 +x_0=0 +y_0=0 +datum=WGS84 +units=m +no_defs',
        )).not.toThrow();
    });

    it('rejects non-finite coordinates on fast-path CRS conversions', () => {
        for (const crs of ['EPSG:4326', 'EPSG:3395', 'EPSG:3857']) {
            expect(() => lonLatToCrs(crs, Number.NaN, 0)).toThrow('finite x/y');
            expect(() => lonLatToCrs(crs, 0, Number.POSITIVE_INFINITY)).toThrow('finite x/y');
            expect(() => crsToLonLat(crs, Number.NaN, 0)).toThrow('finite x/y');
            expect(() => crsToLonLat(crs, 0, Number.NEGATIVE_INFINITY)).toThrow('finite x/y');
        }
    });

    it('computes finite crsScaleAt near and at the Web Mercator polar clamp', () => {
        const northPoleEdge = lonLatToCrs('EPSG:3857', 0, WEB_MERCATOR_MAX_LAT);
        const scaleNorth = crsScaleAt('EPSG:3857', northPoleEdge);
        expect(Number.isFinite(scaleNorth.x) && scaleNorth.x > 0).toBe(true);
        expect(Number.isFinite(scaleNorth.y) && scaleNorth.y > 0).toBe(true);

        const southPoleEdge = lonLatToCrs('EPSG:3857', 0, -WEB_MERCATOR_MAX_LAT);
        const scaleSouth = crsScaleAt('EPSG:3857', southPoleEdge);
        expect(Number.isFinite(scaleSouth.x) && scaleSouth.x > 0).toBe(true);
        expect(Number.isFinite(scaleSouth.y) && scaleSouth.y > 0).toBe(true);
    });
});
