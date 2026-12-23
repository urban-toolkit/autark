import { ensureAutkIds, type AutkId } from '@urban-toolkit/autk-core';
import type { FeatureCollection, Geometry } from 'geojson';

/** Identify the shared source first. Results retain nested attributes and geometry as submitted. */
export function snapshotFeatures<G extends Geometry | null>(collection: FeatureCollection<G>) {
    return structuredClone(ensureAutkIds(collection));
}

/** Local addresses are valid only for this already validated sequence. */
export function featureRows(features: readonly { autkId: AutkId }[]): ReadonlyMap<AutkId, number> {
    const rows = new Map<AutkId, number>();
    features.forEach(({ autkId }, row) => rows.set(autkId, row));
    return rows;
}
