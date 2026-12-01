import { csvParseRows } from 'd3';
import type { FeatureCollection, Feature, Geometry, Point } from 'geojson';
import type { UrbaneLevel } from './config';

export type CsvTable = { headers: string[]; rows: string[][] };
export type CsvAggregation = 'count' | 'avg' | 'sum';
export type CsvIndicator = {
    id: string; label: string; weight: number; lowerIsBetter: boolean;
    values: Record<UrbaneLevel, Map<string, number | null>>;
};
export type CsvJoinReport = {
    rows: number; missingValues: number;
    neighborhoods: { matchedFeatures: number; totalFeatures: number };
    buildings: { matchedFeatures: number; totalFeatures: number };
};

/** CSV records are observations, not keyed neighborhood/building attributes. */
export function parseIndicatorCsv(text: string): CsvTable {
    if (text.length > 10 * 1024 * 1024) throw new Error('CSV files must be at most 10 MB.');
    const records = csvParseRows(text.replace(/^\uFEFF/, '')).filter(row => row.some(cell => cell.trim()));
    const headers = records.shift()?.map(header => header.trim()) ?? [];
    if (headers.length < 2 || headers.some(header => !header) || new Set(headers.map(header => header.toLowerCase())).size !== headers.length) {
        throw new Error('Provide at least two uniquely named, nonempty CSV columns.');
    }
    if (!records.length || records.length > 100000) throw new Error('Provide between 1 and 100,000 data rows.');
    const bad = records.findIndex(row => row.length !== headers.length);
    if (bad >= 0) throw new Error(`CSV row ${bad + 2} has a different number of columns than the header.`);
    return { headers, rows: records };
}

/** Validate WGS84 coordinates and use generated row keys, just as the default point datasets do. */
export function prepareCsvPoints(table: CsvTable, aggregation: CsvAggregation, valueColumn = '') {
    if (!['count', 'avg', 'sum'].includes(aggregation)) throw new Error('Choose count, average, or sum.');
    const latitude = table.headers.findIndex(header => header.toLowerCase() === 'latitude');
    const longitude = table.headers.findIndex(header => header.toLowerCase() === 'longitude');
    if (latitude < 0 || longitude < 0) throw new Error('CSV files need latitude and longitude columns (WGS84), like the default datasets.');
    const valueIndex = table.headers.indexOf(valueColumn);
    if (aggregation !== 'count' && (valueIndex < 0 || valueIndex === latitude || valueIndex === longitude)) {
        throw new Error('Choose a numeric column other than latitude or longitude.');
    }
    let missingValues = 0;
    const features = table.rows.map((row, index): Feature<Point> => {
        const lat = Number(row[latitude]), lon = Number(row[longitude]);
        if (!row[latitude].trim() || !row[longitude].trim() || !Number.isFinite(lat) || !Number.isFinite(lon)
            || lat < -90 || lat > 90 || lon < -180 || lon > 180) {
            throw new Error(`CSV row ${index + 2} has invalid latitude/longitude coordinates.`);
        }
        const text = valueIndex < 0 ? '' : row[valueIndex].trim();
        const value = aggregation === 'count' ? 1 : text === '' ? null : Number(text);
        if (value !== null && !Number.isFinite(value)) throw new Error(`CSV row ${index + 2}: "${text}" is not a finite number.`);
        if (value === null) missingValues++;
        return { type: 'Feature', geometry: { type: 'Point', coordinates: [lon, lat] }, properties: { key: index + 1, value } };
    });
    return { collection: { type: 'FeatureCollection', features } as FeatureCollection<Point>, missingValues };
}

/** Internal identity used to attach cached spatial results; never selected by the CSV caller. */
export function csvFeatureIdentity(feature: Feature<Geometry | null>, level: UrbaneLevel): string {
    const key = level === 'neighborhoods' ? feature.properties?.nta2020 ?? feature.properties?.ntaname ?? feature.id
        : feature.properties?.building_id ?? feature.id;
    if (key === undefined || key === null) throw new Error('A spatial join target has no stable feature identity.');
    return String(key);
}

/** Apply both-level spatial results, normalizing the current view just like the default datasets. */
export function applyCsvIndicators(collection: FeatureCollection, indicators: readonly CsvIndicator[], level: UrbaneLevel): FeatureCollection {
    if (!indicators.length) return collection;
    const columns = indicators.map(indicator => {
        const values = collection.features.map(feature => indicator.values[level].get(csvFeatureIdentity(feature, level)) ?? null);
        const finite = values.filter((value): value is number => value !== null && Number.isFinite(value));
        const min = finite.length ? Math.min(...finite) : 0, max = finite.length ? Math.max(...finite) : 0;
        return { indicator, values, min, max };
    });
    return { ...collection, features: collection.features.map((feature, index) => {
        const csv: Record<string, number | null> = {};
        const csvNormalized: Record<string, number> = {};
        for (const { indicator, values, min, max } of columns) {
            const raw = values[index];
            csv[indicator.id] = raw;
            const normalized = raw === null || min === max ? 0 : (raw - min) / (max - min);
            csvNormalized[indicator.id] = raw === null ? 0 : indicator.lowerIsBetter ? 1 - normalized : normalized;
        }
        return { ...feature, properties: { ...feature.properties, csv, csvNormalized } };
    }) };
}
