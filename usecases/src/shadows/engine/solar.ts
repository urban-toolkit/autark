import { getPosition } from 'suncalc';

/** Apparent solar position (including atmospheric refraction), in degrees clockwise from true north. */
export function solarPosition(timestamp: string, latitude: number, longitude: number): {
    elevationDegrees: number;
    azimuthDegrees: number;
} {
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})$/.test(timestamp)) {
        throw new Error('Timestamp must be ISO 8601 with an explicit UTC offset.');
    }
    const date = new Date(timestamp);
    if (!Number.isFinite(date.getTime())) throw new Error('Invalid timestamp.');
    if (!Number.isFinite(latitude) || !Number.isFinite(longitude) || Math.abs(latitude) > 90 || Math.abs(longitude) > 180) {
        throw new Error('Solar coordinates must be finite WGS84 latitude and longitude.');
    }
    const sun = getPosition(date, latitude, longitude);
    return {
        elevationDegrees: sun.altitude,
        azimuthDegrees: sun.azimuth,
    };
}
