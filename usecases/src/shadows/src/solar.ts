import { getPosition } from 'suncalc';

/** Apparent solar position (including atmospheric refraction), in degrees clockwise from true north. */
export function solarPosition(
    timestamp: string,
    latitude: number,
    longitude: number,
): {
    elevationDegrees: number;
    azimuthDegrees: number;
} {
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})$/.test(timestamp)) {
        throw new Error('Timestamp must be ISO 8601 with an explicit UTC offset.');
    }
    const date = new Date(timestamp);
    if (!Number.isFinite(date.getTime())) throw new Error('Invalid timestamp.');
    if (
        !Number.isFinite(latitude) ||
        !Number.isFinite(longitude) ||
        Math.abs(latitude) > 90 ||
        Math.abs(longitude) > 180
    ) {
        throw new Error('Solar coordinates must be finite WGS84 latitude and longitude.');
    }
    const sun = getPosition(date, latitude, longitude);
    return {
        elevationDegrees: sun.altitude,
        azimuthDegrees: sun.azimuth,
    };
}

/**
 * IANA local-time conversion and DST-safe daily sample generation for Shadow Profiler.
 *
 * Recurring multi-day windows keep the same local wall-clock start time on each
 * calendar date in the city's IANA time zone rather than adding fixed 86,400 s
 * UTC offsets across daylight-saving transitions.
 */

const LOCAL_WALL_RE = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/;

interface WallParts {
    year: number;
    month: number;
    day: number;
    hour: number;
    minute: number;
    second: number;
}

const formatters = new Map<string, Intl.DateTimeFormat>();

function getFormatter(timeZone: string): Intl.DateTimeFormat {
    let formatter = formatters.get(timeZone);
    if (!formatter) {
        formatter = new Intl.DateTimeFormat('en-US', {
            timeZone,
            year: 'numeric',
            month: '2-digit',
            day: '2-digit',
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit',
            hourCycle: 'h23',
        });
        formatters.set(timeZone, formatter);
    }
    return formatter;
}

function getZonedWallParts(utcMs: number, timeZone: string): WallParts {
    const parts = getFormatter(timeZone).formatToParts(new Date(utcMs));
    const read = (type: Intl.DateTimeFormatPartTypes) => Number(parts.find((p) => p.type === type)?.value ?? '0');
    const rawHour = read('hour');
    return {
        year: read('year'),
        month: read('month'),
        day: read('day'),
        hour: rawHour === 24 ? 0 : rawHour,
        minute: read('minute'),
        second: read('second'),
    };
}

function wallPartsToEpochMs(parts: WallParts): number {
    return Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second);
}

/** Parses a `YYYY-MM-DDTHH:mm[:ss]` local wall-clock string into numeric fields. */
export function parseLocalWallTime(value: string): WallParts {
    const match = LOCAL_WALL_RE.exec(value.trim());
    if (!match) {
        throw new Error(`Invalid local date/time "${value}". Expected YYYY-MM-DDTHH:mm.`);
    }
    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    const hour = Number(match[4]);
    const minute = Number(match[5]);
    const second = match[6] ? Number(match[6]) : 0;
    const probe = new Date(Date.UTC(year, month - 1, day, hour, minute, second));
    if (
        probe.getUTCFullYear() !== year ||
        probe.getUTCMonth() !== month - 1 ||
        probe.getUTCDate() !== day ||
        hour > 23 ||
        minute > 59 ||
        second > 59
    ) {
        throw new Error(`Out-of-range local date/time "${value}".`);
    }
    return { year, month, day, hour, minute, second };
}

/**
 * Resolves a local wall-clock time in an IANA time zone to a UTC `Date`.
 *
 * - For repeated fall-back times, returns the earlier (DST) occurrence.
 * - For nonexistent spring-forward times, shifts forward by the transition offset
 *   to the first valid local instant after the gap.
 */
export function localWallTimeToUtc(localDateTime: string, timeZone: string): Date {
    const target = parseLocalWallTime(localDateTime);
    const targetAsUtc = wallPartsToEpochMs(target);

    // Two-pass fixed-point iteration resolves standard, DST, and transition boundaries.
    let guess = targetAsUtc;
    for (let i = 0; i < 3; i++) {
        const observed = getZonedWallParts(guess, timeZone);
        const diff = targetAsUtc - wallPartsToEpochMs(observed);
        if (diff === 0) break;
        guess += diff;
    }

    // Check if an earlier instant (e.g. 1 hour before during fall-back) maps to the exact same wall time.
    const earlier = guess - 3_600_000;
    if (wallPartsToEpochMs(getZonedWallParts(earlier, timeZone)) === targetAsUtc) {
        return new Date(earlier);
    }

    return new Date(guess);
}

/** Adds `deltaDays` calendar days to a `YYYY-MM-DDTHH:mm[:ss]` wall-clock string. */
export function addLocalCalendarDays(localDateTime: string, deltaDays: number): string {
    const p = parseLocalWallTime(localDateTime);
    const shifted = new Date(Date.UTC(p.year, p.month - 1, p.day + deltaDays));
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${shifted.getUTCFullYear()}-${pad(shifted.getUTCMonth() + 1)}-${pad(shifted.getUTCDate())}T${pad(p.hour)}:${pad(p.minute)}:${pad(p.second)}`;
}

/**
 * Generates UTC ISO sample instants grouped by day.
 *
 * - When `timeZone` is provided and `timestamp` has no explicit offset (`Z` / `±HH:MM`),
 *   each day starts at the same local wall-clock time in `timeZone`.
 * - When `timestamp` already carries an explicit UTC offset, preserves exact UTC stepping
 *   for backward compatibility.
 */
export function buildDailySampleInstants(
    timestamp: string,
    hours: number,
    days: number,
    stepMinutes: number,
    timeZone?: string,
): string[][] {
    const hasExplicitOffset = /(?:Z|[+-]\d{2}:\d{2})$/i.test(timestamp.trim());
    const instant = hours === 0;

    if (timeZone && !hasExplicitOffset) {
        if (instant) {
            return [[localWallTimeToUtc(timestamp, timeZone).toISOString()]];
        }
        const stepsPerDay = Math.round((hours * 60) / stepMinutes);
        return Array.from({ length: days }, (_, day) => {
            const localDayStart = addLocalCalendarDays(timestamp, day);
            const dayStartUtcMs = localWallTimeToUtc(localDayStart, timeZone).getTime();
            return Array.from({ length: stepsPerDay }, (_, index) =>
                new Date(dayStartUtcMs + (index + 0.5) * stepMinutes * 60_000).toISOString(),
            );
        });
    }

    const startMs = new Date(timestamp).getTime();
    if (!Number.isFinite(startMs)) {
        throw new Error(`Invalid timestamp "${timestamp}".`);
    }
    if (instant) {
        return [[new Date(startMs).toISOString()]];
    }
    const stepsPerDay = Math.round((hours * 60) / stepMinutes);
    return Array.from({ length: days }, (_, day) =>
        Array.from({ length: stepsPerDay }, (_, index) =>
            new Date(startMs + day * 86_400_000 + (index + 0.5) * stepMinutes * 60_000).toISOString(),
        ),
    );
}
