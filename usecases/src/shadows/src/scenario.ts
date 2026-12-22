import { createCoordinateTransform, DEFAULT_WORKSPACE_CRS } from '@urban-toolkit/autk-core';
import type { Feature, FeatureCollection, Polygon } from 'geojson';
import { intersection } from 'polyclip-ts';
import { buildingFootprint, buildMassingFeature, ringToFootprintFeature, type MassingBlock } from '../../shared/building-massing';
import { computeRoiMetrics, type RoiMask, type RoiMetrics, type RoiPolygon, type ShadowMetricMode } from './metrics';

export type BuildingEdit =
    | { kind: 'demolish'; sourceId: string }
    | {
          kind: 'replace';
          sourceId: string;
          heightMeters: number;
          baseHeightMeters?: number;
          blocks?: readonly MassingBlock[];
      }
    | {
          kind: 'add' | 'redevelop';
          sourceId: string;
          footprint: RoiPolygon;
          heightMeters: number;
          baseHeightMeters?: number;
          blocks?: readonly MassingBlock[];
      };

export interface ScenarioDiffMetrics {
    mode: ShadowMetricMode;
    baseline: RoiMetrics;
    proposed: RoiMetrics;
    /** Signed net change in shadowed/weighted ROI area (`proposed - baseline`, m²). */
    netAreaDeltaM2: number;
    /** Positive time-weighted added shadow area across ROI cells where `proposed > baseline` (m²). */
    addedAreaM2: number;
    /** Positive time-weighted removed shadow area across ROI cells where `proposed < baseline` (m²). */
    removedAreaM2: number;
    /** Largest positive increase (`proposed - baseline`) across valid ROI cells. */
    maxAdded: number;
    /** Largest negative decrease magnitude (`baseline - proposed`) across valid ROI cells. */
    maxRemoved: number;
    /** Ground area (m²) of ROI cells with `proposed - baseline > 30` min (Central Park recipe threshold). */
    affectedOver30MinM2: number;
    /** Ground area (m²) of ROI cells with `proposed - baseline > 60` min (alternate scenario threshold). */
    affectedOver60MinM2: number;
}

function validateHeight(heightMeters: number, baseHeightMeters = 0): void {
    if (!Number.isFinite(heightMeters) || heightMeters <= 0) {
        throw new Error('Building height must be a finite positive number in meters.');
    }
    if (!Number.isFinite(baseHeightMeters) || baseHeightMeters < 0) {
        throw new Error('Building base height must be finite and non-negative.');
    }
    if (heightMeters <= baseHeightMeters) {
        throw new Error('Building height must exceed its base height.');
    }
}

function validateFootprint(footprint: RoiPolygon): [number, number][] {
    if (!Array.isArray(footprint) || footprint.length < 3) {
        throw new Error('Vacant-lot footprint requires at least 3 WGS84 [lon, lat] vertices.');
    }
    const ring: [number, number][] = footprint.map(([lon, lat]) => {
        if (!Number.isFinite(lon) || !Number.isFinite(lat) || lon < -180 || lon > 180 || lat < -90 || lat > 90) {
            throw new Error(`Invalid WGS84 footprint coordinate [${lon}, ${lat}].`);
        }
        return [lon, lat];
    });
    const first = ring[0];
    const last = ring[ring.length - 1];
    if (first[0] !== last[0] || first[1] !== last[1]) {
        ring.push([first[0], first[1]]);
    }
    if (ring.length < 4) {
        throw new Error('Vacant-lot footprint must have at least 3 distinct vertices.');
    }
    return ring;
}

function getSourceId(feature: Feature): string {
    return String(feature.properties?.building_id ?? feature.id ?? '');
}

/**
 * Applies height changes, demolitions, replacements and legacy additions to an immutable
 * baseline building `FeatureCollection`, returning a new proposed `FeatureCollection`.
 */
export function applyScenarioEdits(
    baseline: FeatureCollection,
    edits: readonly BuildingEdit[],
    workspaceCrs = DEFAULT_WORKSPACE_CRS,
): FeatureCollection {
    if (!edits.length) {
        return { ...baseline, features: baseline.features.slice() };
    }

    const toWorkspace = createCoordinateTransform('EPSG:4326', workspaceCrs);
    let features = baseline.features.slice();

    for (const edit of edits) {
        if (!edit.sourceId.trim()) {
            throw new Error('Scenario edit requires a non-empty sourceId.');
        }

        if (edit.kind === 'demolish') {
            features = features.filter((f) => getSourceId(f) !== edit.sourceId);
            continue;
        }

        if (edit.kind === 'replace') {
            if (edit.blocks?.length) {
                features = features.map((f) => {
                    if (getSourceId(f) !== edit.sourceId) return f;
                    return buildMassingFeature(f, edit.blocks!, { id: edit.sourceId });
                });
                continue;
            }
            validateHeight(edit.heightMeters, edit.baseHeightMeters ?? 0);
            const baseHeight = edit.baseHeightMeters ?? 0;
            features = features.map((f) => {
                if (getSourceId(f) !== edit.sourceId) return f;
                const props: Record<string, unknown> = {
                    ...(f.properties ?? {}),
                    height: edit.heightMeters,
                    min_height: baseHeight,
                };
                if (Array.isArray(props.parts)) {
                    props.parts = props.parts.map((part: Record<string, unknown>) => ({
                        ...part,
                        height: edit.heightMeters,
                        min_height: baseHeight,
                    }));
                }
                return { ...f, properties: props };
            });
            continue;
        }

        const wgs84Ring = validateFootprint(edit.footprint);
        const projectedRing = wgs84Ring.map((pt) => toWorkspace(pt) as [number, number]);
        if (edit.kind === 'redevelop') {
            const site = baseline.features.find(f => getSourceId(f) === edit.sourceId);
            const original = site && buildingFootprint(site);
            if (!original?.length || !intersection(original, [projectedRing]).length) {
                throw new Error('Draw a footprint that overlaps the cleared site.');
            }
        }
        let addedFeature: Feature;
        if (edit.blocks?.length) {
            const basePoly = ringToFootprintFeature(projectedRing, edit.sourceId);
            const massing = buildMassingFeature(basePoly, edit.blocks, { id: edit.sourceId });
            addedFeature = {
                ...massing,
                properties: {
                    ...massing.properties,
                    building: 'yes',
                    scenarioAdded: true,
                },
            };
        } else {
            validateHeight(edit.heightMeters, edit.baseHeightMeters ?? 0);
            const polygon: Polygon = { type: 'Polygon', coordinates: [projectedRing] };
            addedFeature = {
                type: 'Feature',
                id: edit.sourceId,
                properties: {
                    building_id: edit.sourceId,
                    building: 'yes',
                    height: edit.heightMeters,
                    min_height: edit.baseHeightMeters ?? 0,
                    scenarioAdded: true,
                },
                geometry: polygon,
            };
        }
        // Replace any prior addition with the same sourceId so repeated edits stay idempotent.
        features = features.filter((f) => getSourceId(f) !== edit.sourceId);
        features.push(addedFeature);
    }

    return { ...baseline, features };
}

/**
 * Computes signed per-cell shadow difference (`proposed - baseline`).
 * Positive values indicate added shadow; negative values indicate removed shadow.
 */
export function computeSignedDelta(baselineValues: ArrayLike<number>, proposedValues: ArrayLike<number>): Float32Array {
    if (baselineValues.length !== proposedValues.length) {
        throw new Error('Baseline and proposed grids must have identical dimensions.');
    }
    const delta = new Float32Array(baselineValues.length);
    for (let i = 0; i < baselineValues.length; i++) {
        const b = baselineValues[i];
        const p = proposedValues[i];
        delta[i] = Number.isFinite(b) && Number.isFinite(p) ? p - b : Number.NaN;
    }
    return delta;
}

/**
 * Computes signed scenario comparison metrics over a fixed ROI mask and analysis window.
 */
export function computeScenarioDiffMetrics(
    baselineValues: ArrayLike<number>,
    proposedValues: ArrayLike<number>,
    roiMask: RoiMask,
    mode: ShadowMetricMode,
    windowMinutes: number,
): { delta: Float32Array; metrics: ScenarioDiffMetrics } {
    const delta = computeSignedDelta(baselineValues, proposedValues);
    const baseline = computeRoiMetrics(baselineValues, roiMask, mode, windowMinutes, delta);
    const proposed = computeRoiMetrics(proposedValues, roiMask, mode, windowMinutes, delta);
    const denom = mode === 'instant' ? 1 : Math.max(windowMinutes, 1);

    let addedWeighted = 0;
    let removedWeighted = 0;
    let maxAdded = 0;
    let maxRemoved = 0;
    let over30Cells = 0;
    let over60Cells = 0;

    for (let i = 0; i < delta.length; i++) {
        if (roiMask.mask[i] !== 1) continue;
        const d = delta[i];
        if (!Number.isFinite(d)) continue;
        if (d > 0) {
            addedWeighted += (mode === 'instant' ? 1 : Math.min(d / denom, 1)) * roiMask.cellAreaM2;
            if (d > maxAdded) maxAdded = d;
            if (mode !== 'instant') {
                if (d > 30) over30Cells++;
                if (d > 60) over60Cells++;
            }
        } else if (d < 0) {
            const mag = -d;
            removedWeighted += (mode === 'instant' ? 1 : Math.min(mag / denom, 1)) * roiMask.cellAreaM2;
            if (mag > maxRemoved) maxRemoved = mag;
        }
    }

    return {
        delta,
        metrics: {
            mode,
            baseline,
            proposed,
            netAreaDeltaM2: proposed.shadowedAreaM2 - baseline.shadowedAreaM2,
            addedAreaM2: addedWeighted,
            removedAreaM2: removedWeighted,
            maxAdded,
            maxRemoved,
            affectedOver30MinM2: over30Cells * roiMask.cellAreaM2,
            affectedOver60MinM2: over60Cells * roiMask.cellAreaM2,
        },
    };
}

/**
 * Applies ROI masking and independent positive/negative visual display thresholds
 * to a signed delta band without mutating the underlying comparison values.
 */
export function buildDiffDisplayBand(
    delta: Float32Array,
    roiMask: RoiMask | null,
    addedThreshold = 0,
    removedThreshold = 0,
): Float32Array {
    const out = new Float32Array(delta.length);
    const addCut = Math.max(0, addedThreshold);
    const remCut = Math.max(0, removedThreshold);
    for (let i = 0; i < delta.length; i++) {
        if (roiMask && roiMask.mask[i] !== 1) {
            out[i] = Number.NaN;
            continue;
        }
        const d = delta[i];
        if (!Number.isFinite(d)) {
            out[i] = Number.NaN;
        } else if (d > 0) {
            out[i] = d >= addCut ? d : 0;
        } else if (d < 0) {
            out[i] = -d >= remCut ? d : 0;
        } else {
            out[i] = 0;
        }
    }
    return out;
}
