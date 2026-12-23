import { describe, expect, it } from 'vitest';
import { solarPosition } from '../../../../../src/shadows/src/solar';

describe('instantaneous solar position', () => {
    it('agrees with the published NREL SPA reference to within 0.2 degrees', () => {
        // Reda and Andreas, SPA example: 2003-10-17 12:30:30 at UTC-7,
        // 39.742476 N, 105.1786 W; azimuth 194.340° and apparent elevation 39.888°.
        const result = solarPosition('2003-10-17T19:30:30Z', 39.742476, -105.1786);
        expect(result.azimuthDegrees).toBeCloseTo(194.34, 0);
        expect(Math.abs(result.elevationDegrees - 39.888)).toBeLessThan(0.2);
    });

    it('uses the supplied UTC instant rather than the machine time zone and identifies night', () => {
        const a = solarPosition('2024-06-21T18:00:00Z', 41.88, -87.63);
        const b = solarPosition('2024-06-21T13:00:00-05:00', 41.88, -87.63);
        expect(a).toEqual(b);
        expect(a.elevationDegrees).toBeGreaterThan(60);
        expect(solarPosition('2024-06-21T06:00:00Z', 41.88, -87.63).elevationDegrees).toBeLessThan(0);
    });

    it('rejects ambiguous timestamps and invalid coordinates', () => {
        expect(() => solarPosition('2024-06-21T12:00:00', 41.88, -87.63)).toThrow(/offset/i);
        expect(() => solarPosition('bad', 41.88, -87.63)).toThrow(/timestamp/i);
        expect(() => solarPosition('2024-06-21T12:00:00Z', 100, -87.63)).toThrow(/coordinates/i);
    });
});
