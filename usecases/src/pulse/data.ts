import { allocateFeatureId, type AutkId } from '@urban-toolkit/autk-core';
import type { FeatureCollection, Point, Polygon } from 'geojson';
import { RESOLUTION_BIN_COUNT, RESOLUTION_ORDER } from './config';
import type { PulseResolution } from './config';

export type BoundingBoxTuple = [number, number, number, number];

export interface HeatmapManifestConfig {
    rows: number;
    columns: number;
    nearDistanceMapUnits: number;
    smoothingSigma: number;
    maxCountDomain: number;
}

export interface DatasetCoverage {
    start: string;
    end: string;
    resolutions: PulseResolution[];
}

export interface DatasetManifest {
    id: string;
    label: string;
    shortLabel: string;
    timeZone: string;
    bounds: BoundingBoxTuple;
    coverage: DatasetCoverage;
    pulseFile: string;
    eventsFile: string;
}

export interface UrbanPulseManifest {
    version: number;
    notice?: string;
    heatmap: HeatmapManifestConfig;
    datasets: DatasetManifest[];
}

export interface ResolutionBeats {
    fn: number[];
    rawFn?: number[];
    maxTime: number[];
    sigMaxTime: number[];
}

export type RankComponents = [number, number, number];

export interface PulseRecord {
    readonly autkId: AutkId;
    /** Stable dataset-qualified ID (`<datasetId>:<sourceId>`). */
    id: string;
    datasetId: string;
    sourceId: string;
    name: string;
    /** GeoJSON `[lon, lat]` adapted from legacy `[lat, lon]`. */
    lonLat: [number, number];
    overallRank: number;
    rankByResolution: Partial<Record<PulseResolution, RankComponents>>;
    beats: Partial<Record<PulseResolution, ResolutionBeats>>;
}

export interface LocalCalendarBins {
    hour: number;
    dayOfWeek: number;
    month: number;
}

export interface ParsedEventsCsv {
    csvMatrix: (string | number)[][];
    eventCount: number;
    countsByBin: Record<PulseResolution, number[]>;
}

const WEEKDAY_TO_INDEX: Record<string, number> = {
    Mon: 0,
    Tue: 1,
    Wed: 2,
    Thu: 3,
    Fri: 4,
    Sat: 5,
    Sun: 6,
};

const FORMATTER_CACHE = new Map<string, Intl.DateTimeFormat>();

function getDateTimeFormatter(timeZone: string): Intl.DateTimeFormat {
    let formatter = FORMATTER_CACHE.get(timeZone);
    if (!formatter) {
        formatter = new Intl.DateTimeFormat('en-US', {
            timeZone,
            year: 'numeric',
            month: '2-digit',
            day: '2-digit',
            weekday: 'short',
            hour: '2-digit',
            hourCycle: 'h23',
        });
        FORMATTER_CACHE.set(timeZone, formatter);
    }
    return formatter;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function assertNonEmptyString(value: unknown, context: string): string {
    if (typeof value !== 'string' || !value.trim()) {
        throw new Error(`${context} must be a non-empty string.`);
    }
    return value.trim();
}

function assertFiniteNumber(value: unknown, context: string): number {
    if (typeof value !== 'number' || !Number.isFinite(value)) {
        throw new Error(`${context} must be a finite number.`);
    }
    return value;
}

function isResolution(value: unknown): value is PulseResolution {
    return typeof value === 'string' && (RESOLUTION_ORDER as readonly string[]).includes(value);
}

function assertValidTimeZone(timeZone: string, context: string): void {
    try {
        getDateTimeFormatter(timeZone);
    } catch {
        throw new Error(`${context}: invalid IANA time zone "${timeZone}".`);
    }
}

export function parseManifest(raw: unknown): UrbanPulseManifest {
    if (!isPlainObject(raw)) {
        throw new Error('Urban Pulse manifest must be a JSON object.');
    }

    const version = assertFiniteNumber(raw.version, 'Manifest version');
    if (version !== 1) {
        throw new Error(`Unsupported Urban Pulse manifest version: ${version}.`);
    }

    if (!isPlainObject(raw.heatmap)) {
        throw new Error('Manifest is missing heatmap configuration.');
    }
    const rows = assertFiniteNumber(raw.heatmap.rows, 'Manifest heatmap.rows');
    const columns = assertFiniteNumber(raw.heatmap.columns, 'Manifest heatmap.columns');
    // Earlier v1 manifests also supplied workspace units under the legacy meters label.
    const nearDistanceMapUnits = assertFiniteNumber(
        raw.heatmap.nearDistanceMapUnits ?? raw.heatmap.nearDistanceMeters, 'Manifest heatmap.nearDistanceMapUnits',
    );
    const smoothingSigma = assertFiniteNumber(raw.heatmap.smoothingSigma, 'Manifest heatmap.smoothingSigma');
    const maxCountDomain = assertFiniteNumber(raw.heatmap.maxCountDomain, 'Manifest heatmap.maxCountDomain');
    if (!Number.isSafeInteger(rows) || rows <= 0 || !Number.isSafeInteger(columns) || columns <= 0) {
        throw new Error('Manifest heatmap rows and columns must be positive integers.');
    }
    if (nearDistanceMapUnits <= 0 || smoothingSigma < 0 || maxCountDomain <= 0) {
        throw new Error('Manifest heatmap parameters must be positive (smoothingSigma >= 0).');
    }

    if (!Array.isArray(raw.datasets) || raw.datasets.length < 2) {
        throw new Error('Urban Pulse manifest must define at least two datasets.');
    }

    const seenIds = new Set<string>();
    const datasets: DatasetManifest[] = raw.datasets.map((entry, idx) => {
        const ctx = `Manifest datasets[${idx}]`;
        if (!isPlainObject(entry)) {
            throw new Error(`${ctx} must be an object.`);
        }
        const id = assertNonEmptyString(entry.id, `${ctx}.id`);
        if (seenIds.has(id)) {
            throw new Error(`Duplicate dataset id "${id}" in manifest.`);
        }
        seenIds.add(id);

        const label = assertNonEmptyString(entry.label, `${ctx}.label`);
        const shortLabel = typeof entry.shortLabel === 'string' && entry.shortLabel.trim()
            ? entry.shortLabel.trim()
            : label;
        const timeZone = assertNonEmptyString(entry.timeZone, `${ctx}.timeZone`);
        assertValidTimeZone(timeZone, `${ctx} (${label})`);

        if (!Array.isArray(entry.bounds) || entry.bounds.length !== 4) {
            throw new Error(`${ctx} (${label}): bounds must be [minLon, minLat, maxLon, maxLat].`);
        }
        const [minLon, minLat, maxLon, maxLat] = entry.bounds.map((v, i) =>
            assertFiniteNumber(v, `${ctx} (${label}).bounds[${i}]`),
        );
        if (minLon < -180 || maxLon > 180 || minLon >= maxLon || minLat < -90 || maxLat > 90 || minLat >= maxLat) {
            throw new Error(`${ctx} (${label}): invalid geographic bounds [${minLon}, ${minLat}, ${maxLon}, ${maxLat}].`);
        }

        if (!isPlainObject(entry.coverage)) {
            throw new Error(`${ctx} (${label}): missing coverage metadata.`);
        }
        const start = assertNonEmptyString(entry.coverage.start, `${ctx} (${label}).coverage.start`);
        const end = assertNonEmptyString(entry.coverage.end, `${ctx} (${label}).coverage.end`);
        if (!Array.isArray(entry.coverage.resolutions) || entry.coverage.resolutions.length === 0) {
            throw new Error(`${ctx} (${label}): coverage.resolutions must be a non-empty array.`);
        }
        const resolutions: PulseResolution[] = [];
        for (const res of entry.coverage.resolutions) {
            if (!isResolution(res)) {
                throw new Error(`${ctx} (${label}): unsupported resolution "${String(res)}".`);
            }
            if (!resolutions.includes(res)) resolutions.push(res);
        }

        const pulseFile = assertNonEmptyString(entry.pulseFile, `${ctx} (${label}).pulseFile`);
        const eventsFile = assertNonEmptyString(entry.eventsFile, `${ctx} (${label}).eventsFile`);

        return {
            id,
            label,
            shortLabel,
            timeZone,
            bounds: [minLon, minLat, maxLon, maxLat],
            coverage: { start, end, resolutions },
            pulseFile,
            eventsFile,
        };
    });

    return {
        version,
        notice: raw.notice === undefined ? undefined : assertNonEmptyString(raw.notice, 'Manifest notice'),
        heatmap: { rows, columns, nearDistanceMapUnits, smoothingSigma, maxCountDomain },
        datasets,
    };
}

function validateBeatSeries(
    datasetLabel: string,
    recordLabel: string,
    resolution: PulseResolution,
    rawBeats: unknown,
): ResolutionBeats {
    const expectedLength = RESOLUTION_BIN_COUNT[resolution];
    const ctx = `${datasetLabel} ${recordLabel} beats.${resolution}`;
    if (!isPlainObject(rawBeats)) {
        throw new Error(`${ctx} must be an object.`);
    }

    const parseNumericSeries = (value: unknown, field: string, binaryOnly: boolean): number[] => {
        if (!Array.isArray(value) || value.length !== expectedLength) {
            throw new Error(`${ctx}.${field} must be an array of length ${expectedLength}.`);
        }
        return value.map((item, idx) => {
            if (typeof item !== 'number' || !Number.isFinite(item)) {
                throw new Error(`${ctx}.${field}[${idx}] must be a finite number.`);
            }
            if (binaryOnly && item !== 0 && item !== 1) {
                throw new Error(`${ctx}.${field}[${idx}] must be 0 or 1.`);
            }
            if (!binaryOnly && item < 0) {
                throw new Error(`${ctx}.${field}[${idx}] must be non-negative.`);
            }
            return item;
        });
    };

    const fn = parseNumericSeries(rawBeats.fn, 'fn', false);
    const maxTime = parseNumericSeries(rawBeats.maxTime, 'maxTime', true);
    const sigMaxTime = parseNumericSeries(rawBeats.sigMaxTime, 'sigMaxTime', true);
    const rawFn = rawBeats.rawFn !== undefined ? parseNumericSeries(rawBeats.rawFn, 'rawFn', false) : undefined;

    for (let i = 0; i < expectedLength; i++) {
        if (sigMaxTime[i] === 1 && maxTime[i] === 0) {
            throw new Error(`${ctx}: sigMaxTime[${i}] is 1 while maxTime[${i}] is 0.`);
        }
    }

    return rawFn ? { fn, rawFn, maxTime, sigMaxTime } : { fn, maxTime, sigMaxTime };
}

export function parsePulseDataset(dataset: DatasetManifest, raw: unknown): PulseRecord[] {
    const rawList = Array.isArray(raw)
        ? raw
        : isPlainObject(raw) && Array.isArray(raw.features)
            ? raw.features
            : null;

    if (!rawList || rawList.length === 0) {
        throw new Error(`${dataset.label}: pulse export must contain a non-empty array of pulses.`);
    }

    const seenQualifiedIds = new Set<string>();

    return rawList.map((entry, idx) => {
        const recordLabel = `pulse[${idx}]`;
        if (!isPlainObject(entry)) {
            throw new Error(`${dataset.label} ${recordLabel}: expected an object.`);
        }

        const rawId = entry.id !== undefined && entry.id !== null && String(entry.id).trim() !== ''
            ? String(entry.id).trim()
            : String(idx);
        const id = `${dataset.id}:${rawId}`;
        if (seenQualifiedIds.has(id)) {
            throw new Error(`${dataset.label}: duplicate pulse id "${rawId}".`);
        }
        seenQualifiedIds.add(id);

        const name = typeof entry.name === 'string' && entry.name.trim()
            ? entry.name.trim()
            : `Pulse ${rawId}`;

        // Legacy exports encode coordinates as [lat, lon]; adapt to GeoJSON [lon, lat].
        if (!Array.isArray(entry.latLng) || entry.latLng.length !== 2) {
            throw new Error(`${dataset.label} ${recordLabel} (${name}): latLng must be [lat, lon].`);
        }
        const lat = assertFiniteNumber(entry.latLng[0], `${dataset.label} ${recordLabel} (${name}) latitude`);
        const lon = assertFiniteNumber(entry.latLng[1], `${dataset.label} ${recordLabel} (${name}) longitude`);
        if (lat < -90 || lat > 90 || lon < -180 || lon > 180) {
            throw new Error(`${dataset.label} ${recordLabel} (${name}): coordinates [${lat}, ${lon}] are out of WGS84 range.`);
        }

        const overallRank = assertFiniteNumber(entry.overallRank, `${dataset.label} ${recordLabel} (${name}) overallRank`);
        if (overallRank < 0) {
            throw new Error(`${dataset.label} ${recordLabel} (${name}): overallRank must be non-negative.`);
        }

        if (!isPlainObject(entry.beats)) {
            throw new Error(`${dataset.label} ${recordLabel} (${name}): missing beats object.`);
        }

        const beats: Partial<Record<PulseResolution, ResolutionBeats>> = {};
        for (const resolution of RESOLUTION_ORDER) {
            if (entry.beats[resolution] !== undefined) {
                beats[resolution] = validateBeatSeries(dataset.label, `${recordLabel} (${name})`, resolution, entry.beats[resolution]);
            }
        }
        if (Object.keys(beats).length === 0) {
            throw new Error(`${dataset.label} ${recordLabel} (${name}): at least one resolution beat series is required.`);
        }

        const rankByResolution: Partial<Record<PulseResolution, RankComponents>> = {};
        if (entry.rankByResolution !== undefined) {
            if (!isPlainObject(entry.rankByResolution)) {
                throw new Error(`${dataset.label} ${recordLabel} (${name}): rankByResolution must be an object.`);
            }
            for (const resolution of RESOLUTION_ORDER) {
                const rawRank = entry.rankByResolution[resolution];
                if (rawRank === undefined) continue;
                if (!Array.isArray(rawRank) || rawRank.length !== 3) {
                    throw new Error(`${dataset.label} ${recordLabel} (${name}): rankByResolution.${resolution} must have 3 components.`);
                }
                const components = rawRank.map((v, cIdx) => {
                    const num = assertFiniteNumber(v, `${dataset.label} ${recordLabel} (${name}) rankByResolution.${resolution}[${cIdx}]`);
                    if (num < 0) {
                        throw new Error(`${dataset.label} ${recordLabel} (${name}): rankByResolution.${resolution}[${cIdx}] must be non-negative.`);
                    }
                    return num;
                }) as RankComponents;
                rankByResolution[resolution] = components;
            }
        }

        return {
            id,
            autkId: allocateFeatureId(),
            datasetId: dataset.id,
            sourceId: rawId,
            name,
            lonLat: [lon, lat],
            overallRank,
            rankByResolution,
            beats,
        };
    });
}

export function pulsesToFeatureCollection(pulses: readonly PulseRecord[]): FeatureCollection<Point> {
    return {
        type: 'FeatureCollection',
        features: pulses.map((pulse, index) => ({
            type: 'Feature',
            id: index,
            autkId: pulse.autkId,
            geometry: {
                type: 'Point',
                coordinates: [pulse.lonLat[0], pulse.lonLat[1]],
            },
            properties: {
                pulseId: pulse.id,
                datasetId: pulse.datasetId,
                sourceId: pulse.sourceId,
                name: pulse.name,
                overallRank: pulse.overallRank,
            },
        })),
    };
}

export function boundsToExtentFeatureCollection(bounds: BoundingBoxTuple): FeatureCollection<Polygon> {
    const [minLon, minLat, maxLon, maxLat] = bounds;
    return {
        type: 'FeatureCollection',
        features: [
            {
                type: 'Feature',
                geometry: {
                    type: 'Polygon',
                    coordinates: [[
                        [minLon, minLat],
                        [maxLon, minLat],
                        [maxLon, maxLat],
                        [minLon, maxLat],
                        [minLon, minLat],
                    ]],
                },
                properties: {
                    role: 'extent',
                },
            },
        ],
    };
}

/**
 * Extracts recurring local-time calendar bins (`hour`: 0-23, `dayOfWeek`: 0=Mon..6=Sun,
 * `month`: 0=Jan..11=Dec) using the dataset's IANA time zone.
 */
export function extractLocalCalendarBins(timestamp: string, timeZone: string): LocalCalendarBins {
    const date = new Date(timestamp);
    if (Number.isNaN(date.getTime())) {
        throw new Error(`Invalid event timestamp "${timestamp}".`);
    }
    const formatter = getDateTimeFormatter(timeZone);
    const parts = formatter.formatToParts(date);
    let hour = -1;
    let month = -1;
    let dayOfWeek = -1;

    for (const part of parts) {
        if (part.type === 'hour') {
            const parsed = Number(part.value);
            hour = parsed === 24 ? 0 : parsed;
        } else if (part.type === 'month') {
            month = Number(part.value) - 1;
        } else if (part.type === 'weekday') {
            dayOfWeek = WEEKDAY_TO_INDEX[part.value] ?? -1;
        }
    }

    if (hour < 0 || hour > 23 || dayOfWeek < 0 || dayOfWeek > 6 || month < 0 || month > 11) {
        throw new Error(`Could not resolve local calendar bins for "${timestamp}" in "${timeZone}".`);
    }

    return { hour, dayOfWeek, month };
}

/**
 * Parses and validates a dataset's raw event CSV, attaching local-time calendar bin columns
 * (`local_hour`, `local_dow`, `local_month`) so DuckDB can filter bins without ICU dependencies.
 */
export function parseEventsCsv(csvText: string, dataset: DatasetManifest): ParsedEventsCsv {
    const lines = csvText
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter((line) => line.length > 0);

    if (lines.length < 2) {
        throw new Error(`${dataset.label}: raw events CSV is empty or missing data rows.`);
    }

    const header = lines[0].split(',').map((col) => col.trim().toLowerCase());
    const tsIdx = header.indexOf('timestamp');
    const latIdx = header.indexOf('latitude');
    const lonIdx = header.indexOf('longitude');
    const idIdx = header.indexOf('event_id');

    if (tsIdx === -1 || latIdx === -1 || lonIdx === -1) {
        throw new Error(`${dataset.label}: raw events CSV must include timestamp, latitude, and longitude columns.`);
    }

    const countsByBin: Record<PulseResolution, number[]> = {
        hour: new Array<number>(24).fill(0),
        dayOfWeek: new Array<number>(7).fill(0),
        month: new Array<number>(12).fill(0),
    };

    const csvMatrix: (string | number)[][] = [
        ['event_id', 'timestamp', 'latitude', 'longitude', 'local_hour', 'local_dow', 'local_month'],
    ];

    const [minLon, minLat, maxLon, maxLat] = dataset.bounds;
    let inBoundsCount = 0;

    for (let i = 1; i < lines.length; i++) {
        const cols = lines[i].split(',');
        const timestamp = (cols[tsIdx] ?? '').trim();
        const lat = Number((cols[latIdx] ?? '').trim());
        const lon = Number((cols[lonIdx] ?? '').trim());
        const eventId = idIdx >= 0 ? (cols[idIdx] ?? String(i)).trim() : String(i);

        if (!Number.isFinite(lat) || !Number.isFinite(lon) || lat < -90 || lat > 90 || lon < -180 || lon > 180) {
            throw new Error(`${dataset.label}: invalid event coordinates on CSV row ${i + 1}.`);
        }

        const bins = extractLocalCalendarBins(timestamp, dataset.timeZone);
        countsByBin.hour[bins.hour] += 1;
        countsByBin.dayOfWeek[bins.dayOfWeek] += 1;
        countsByBin.month[bins.month] += 1;

        if (lon >= minLon && lon <= maxLon && lat >= minLat && lat <= maxLat) {
            inBoundsCount += 1;
        }

        csvMatrix.push([eventId, timestamp, lat, lon, bins.hour, bins.dayOfWeek, bins.month]);
    }

    if (inBoundsCount === 0) {
        throw new Error(`${dataset.label}: none of the raw events fall inside the dataset bounds.`);
    }

    return {
        csvMatrix,
        eventCount: lines.length - 1,
        countsByBin,
    };
}

export function resolveAssetUrl(baseUrl: string, relativePath: string): string {
    const normalizedBase = baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`;
    const normalizedPath = relativePath.startsWith('/') ? relativePath.slice(1) : relativePath;
    return `${normalizedBase}${normalizedPath}`;
}

export async function fetchManifest(baseUrl: string, manifestRelativePath: string): Promise<UrbanPulseManifest> {
    const url = resolveAssetUrl(baseUrl, manifestRelativePath);
    const response = await fetch(url, { headers: { Accept: 'application/json' } });
    if (!response.ok) {
        throw new Error(`Failed to load Urban Pulse manifest "${manifestRelativePath}" (${response.status}).`);
    }
    return parseManifest(await response.json());
}

export async function fetchPulseDataset(dataUrl: string, dataset: DatasetManifest): Promise<PulseRecord[]> {
    const url = resolveAssetUrl(dataUrl, dataset.pulseFile);
    const response = await fetch(url, { headers: { Accept: 'application/json' } });
    if (!response.ok) {
        throw new Error(`${dataset.label}: failed to load pulse export "${dataset.pulseFile}" (${response.status}).`);
    }
    return parsePulseDataset(dataset, await response.json());
}

export async function fetchEventsCsvText(dataUrl: string, dataset: DatasetManifest): Promise<string> {
    const url = resolveAssetUrl(dataUrl, dataset.eventsFile);
    const response = await fetch(url, { headers: { Accept: 'text/csv' } });
    if (!response.ok) {
        throw new Error(`${dataset.label}: failed to load raw events "${dataset.eventsFile}" (${response.status}).`);
    }
    return response.text();
}
