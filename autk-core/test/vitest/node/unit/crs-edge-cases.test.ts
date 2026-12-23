import proj4 from 'proj4';
import { describe, expect, it } from 'vitest';
import { crsScaleAt, crsToLonLat, isSupportedCrs, lonLatToCrs, registerCrs, WEB_MERCATOR_MAX_LAT } from '../../../../src/crs';

describe('CRS edge cases (R15)', () => {
    it('treats re-registering EPSG:3395 with its built-in definition as idempotent', () => {
        expect(() => registerCrs(
            'EPSG:3395',
            '+proj=merc +lon_0=0 +k=1 +x_0=0 +y_0=0 +datum=WGS84 +units=m +no_defs',
        )).not.toThrow();
    });

    it('accepts a CRS already registered directly in proj4 with the same PROJ definition', () => {
        const def = '+proj=utm +zone=24 +south +datum=WGS84 +units=m +no_defs';
        proj4.defs('AUTK:PREEXISTING_UTM24S', def);
        expect(() => registerCrs('AUTK:PREEXISTING_UTM24S', def)).not.toThrow();
        expect(() => registerCrs('AUTK:PREEXISTING_UTM24S', '+proj=longlat')).toThrow(/Cannot redefine/);
    });

    it('treats re-registering a WKT CRS with the same definition as idempotent and rejects conflicts', () => {
        const wkt = 'GEOGCS["WGS 84",DATUM["WGS_1984",SPHEROID["WGS 84",6378137,298.257223563]],PRIMEM["Greenwich",0],UNIT["degree",0.0174532925199433]]';
        expect(() => registerCrs('AUTK:TEST_WKT_WGS84', wkt)).not.toThrow();
        expect(() => registerCrs('AUTK:TEST_WKT_WGS84', wkt)).not.toThrow();
        expect(() => registerCrs('AUTK:TEST_WKT_WGS84', '+proj=longlat')).toThrow(/Cannot redefine/);
    });

    it('defines a CRS in its own proj4 when another loaded copy of autk-core already recorded it', () => {
        // A page can load autk-core twice, each copy bundled with its own proj4: two widget bundles, for example.
        // The copies share the record of registered definitions, but not proj4's definitions.
        const def = '+proj=utm +zone=23 +south +datum=WGS84 +units=m +no_defs';
        const shared = (globalThis as unknown as Record<symbol, Map<string, string>>)[
            Symbol.for('@urban-toolkit/autk-core/registered-crs-definitions')
        ];
        shared.set('AUTK:OTHER_COPY_UTM23S', def);
        // The shared definition is usable even before the local Proj4js registry is populated.
        expect(isSupportedCrs('AUTK:OTHER_COPY_UTM23S')).toBe(true);
        expect(() => registerCrs('AUTK:OTHER_COPY_UTM23S', def)).not.toThrow();
        expect(isSupportedCrs('AUTK:OTHER_COPY_UTM23S')).toBe(true);
        expect(() => registerCrs('AUTK:OTHER_COPY_UTM23S', def)).not.toThrow();
        expect(() => registerCrs('AUTK:OTHER_COPY_UTM23S', '+proj=longlat')).toThrow(/Cannot redefine/);
    });

    it('rejects a definition that conflicts with the one another loaded copy of autk-core recorded', () => {
        const shared = (globalThis as unknown as Record<symbol, Map<string, string>>)[
            Symbol.for('@urban-toolkit/autk-core/registered-crs-definitions')
        ];
        shared.set('AUTK:OTHER_COPY_CONFLICT', '+proj=utm +zone=22 +south +datum=WGS84 +units=m +no_defs');
        expect(() => registerCrs('AUTK:OTHER_COPY_CONFLICT', '+proj=longlat')).toThrow(/Cannot redefine/);
        // A rejected redefinition must leave the original southern UTM zone usable.
        expect(lonLatToCrs('AUTK:OTHER_COPY_CONFLICT', -51, 0)[0]).toBeCloseTo(500000);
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
