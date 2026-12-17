import type { AutkId } from '@urban-toolkit/autk-core';
import type { GeoJsonProperties } from 'geojson';

/**
 * Datum contract bound to interactive marks.
 *
 * `autkIds` must always reference source feature IDs from the original
 * input collection (never DOM position indices).
 */
export type AutkDatum = GeoJsonProperties & {
    /** Source feature IDs from the original GeoJSON input collection. */
    autkIds?: AutkId[];
};
