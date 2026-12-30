/**
 * @module AutkComputeViewpoint
 * Viewpoint resolution and camera sampling helpers for render pipelines.
 *
 * This module derives camera origins from a viewpoints collection, expands
 * them into sampled camera positions, and builds view-projection matrices.
 */

import { FeatureCollection, MultiPoint } from 'geojson';

import {
    BuildingWindowLayoutEntry,
    Camera,
    computeOrigin,
    ensureAutkIds,
    type IdentifiedCollection,
    type AutkId,
    computeGeometryCentroid,
    TriangulatorBuildingWithWindows,
} from '@urban-toolkit/autk-core';

import type { RenderCollection } from './types';
import { featureRows } from '../../feature-snapshot';
import type { RenderViewSampling, RenderViewpointStrategy, RenderViewpoints } from '../types';

const BUILDING_WINDOW_DIRECTION_OFFSETS = [-30, 0, 30] as const;

/** View origin derived from a source feature. */
export interface ViewOrigin {
    /** Session ID of the viewpoint feature. */
    autkId: AutkId;

    /** World-space origin used as the camera eye position. */
    origin: [number, number, number];
}

/** Concrete camera sample resolved from a view origin or supplied by the caller. */
export interface CameraSample {
    /** Session ID of the resolved viewpoint or generated window. */
    autkId: AutkId;

    /** Camera eye position in world space. */
    eye: [number, number, number];

    /** Look-at point paired with the sampled eye position. */
    lookAt: [number, number, number];
}

/** Resolved viewpoints and any strategy-specific auxiliary data. */
export interface ResolvedRenderViewpoints {
    /** Viewpoints collection used as the basis for sampling and result alignment. */
    collection: RenderCollection;

    /** Local addresses shared by validation and all batches of this request. */
    sampleRows: ReadonlyMap<AutkId, number>;

    /** Shared XY origin for the scene and the cameras. */
    origin: [number, number];

    /** Camera samples generated from the resolved viewpoint strategy. */
    samples: CameraSample[];

    /** Window layout returned by the building-window strategy, if used. */
    windows?: BuildingWindowLayoutEntry[];
}

/**
 * Derives view origins from feature geometry centroids.
 *
 * @param collection GeoJSON FeatureCollection to extract origins from.
 * @returns Array of view origins, one per feature with a valid geometry.
 * @throws Never throws. Features without geometry are silently skipped.
 * @example
 * const origins = generateViewOrigins(buildingsFC);
 * // origins → [{ autkId: 87, origin: [151.2, -33.8, 0] }, ...]
 */
export function generateViewOrigins(collection: FeatureCollection): ViewOrigin[] {
    return viewOrigins(ensureAutkIds(collection));
}

function viewOrigins(collection: IdentifiedCollection<FeatureCollection>): ViewOrigin[] {
    const origins: ViewOrigin[] = [];

    collection.features.forEach(feature => {
        if (!feature.geometry) return;

        const origin = computeGeometryCentroid(feature.geometry);
        if (!origin) return;

        origins.push({ autkId: feature.autkId, origin });
    });

    return origins;
}

/**
 * Expands view origins into camera samples around a horizontal ring.
 *
 * @param origins View origins from {@link generateViewOrigins}.
 * @param viewSampling Sampling controls for direction count, azimuth offset, and pitch.
 * @returns Array of camera samples, one per direction per origin.
 * @throws Never throws.
 * @example
 * const samples = expandCameraSamples(origins, { directions: 4, pitchDeg: 30 });
 * // samples.length → origins.length * 4
 */
export function expandCameraSamples(origins: ViewOrigin[], viewSampling: RenderViewSampling = {}): CameraSample[] {
    const directions = Math.max(1, Math.floor(viewSampling.directions ?? 1));
    const azimuthOffsetDeg = viewSampling.azimuthOffsetDeg ?? 0;
    const pitchRad = degToRad(viewSampling.pitchDeg ?? 0);
    const samples: CameraSample[] = [];

    for (const viewOrigin of origins) {
        for (let i = 0; i < directions; i++) {
            const azimuthDeg = azimuthOffsetDeg + (360 / directions) * i;
            const azimuthRad = degToRad(azimuthDeg);
            const cosPitch = Math.cos(pitchRad);
            const dirX = Math.cos(azimuthRad) * cosPitch;
            const dirY = Math.sin(azimuthRad) * cosPitch;
            const dirZ = Math.sin(pitchRad);

            samples.push({
                autkId: viewOrigin.autkId,
                eye: [...viewOrigin.origin],
                lookAt: [viewOrigin.origin[0] + dirX, viewOrigin.origin[1] + dirY, viewOrigin.origin[2] + dirZ],
            });
        }
    }

    return samples;
}

/**
 * Resolves a viewpoints configuration into a collection and camera samples.
 *
 * @param viewpoints Viewpoints collection with a strategy and sampling controls, or with camera samples.
 * @param coordinateOrigin Optional shared XY origin in workspace units.
 * @returns Resolved collection, samples, and optional building-window layout.
 * @throws If `samples` accompanies a strategy or sampling, names an unknown feature or has no view direction.
 * @example
 * const resolved = resolveRenderViewpoints({
 *   collection: fc,
 *   strategy: { type: 'centroid' },
 *   sampling: { directions: 8 },
 * });
 */
export function resolveRenderViewpoints(
    viewpoints: RenderViewpoints,
    coordinateOrigin?: [number, number],
): ResolvedRenderViewpoints {
    if (viewpoints.samples) {
        if (viewpoints.strategy || viewpoints.sampling) {
            throw new Error('ComputeRender: viewpoints.samples takes the place of strategy and sampling. Remove them or remove samples.');
        }
        const collection = ensureAutkIds(viewpoints.collection);
        const sampleRows = featureRows(collection.features);
        const samples = captureSamples(viewpoints.samples, sampleRows);
        return { collection, sampleRows, samples, origin: coordinateOrigin ?? eyeOrigin(samples) };
    }

    const collection = viewpoints.collection;
    const strategy: RenderViewpointStrategy = viewpoints.strategy ?? { type: 'centroid' };
    const sampling: RenderViewSampling = viewpoints.sampling ?? {};

    if (strategy.type === 'building-windows') {
        const layout = TriangulatorBuildingWithWindows.buildWindowLayout(collection, strategy.floors);
        return {
            collection: layout.collection,
            sampleRows: featureRows(layout.collection.features),
            origin: coordinateOrigin ?? computeOrigin(layout.collection),
            samples: buildBuildingWindowCameraSamples(layout),
            windows: layout.windows,
        };
    }

    const identified = ensureAutkIds(collection);
    const origins = viewOrigins(identified);
    return {
        collection: identified,
        sampleRows: featureRows(identified.features),
        origin: coordinateOrigin ?? computeOrigin(identified),
        samples: expandCameraSamples(origins, sampling),
    };
}

/**
 * Builds view-projection matrices for sampled viewpoints, shifted by origin.
 *
 * @param samples Explicit or generated camera samples with a nonzero view direction.
 * @param origin Reference origin used to shift sample positions into local coordinates.
 * @param fovDeg Horizontal field of view in degrees.
 * @param near Near clipping plane distance.
 * @param far Far clipping plane distance.
 * @returns `Float32Array` of packed 16-element view-projection matrices in sample order.
 * @throws If the view direction has zero or nonfinite length.
 * @example
 * const matrices = buildCameraMatrices(samples, [151.2, -33.8], 90, 1, 5000);
 * // matrices.length → samples.length * 16
 */
export function buildCameraMatrices(
    samples: CameraSample[],
    origin: [number, number],
    fovDeg: number,
    near: number,
    far: number,
): Float32Array {
    const cameras = new Float32Array(samples.length * 16);

    for (let i = 0; i < samples.length; i++) {
        const sample = samples[i];
        const eye: [number, number, number] = [sample.eye[0] - origin[0], sample.eye[1] - origin[1], sample.eye[2]];
        // Choose the up vector by angle and keep even short sight lines above lookAt's distance tolerance.
        const dx = sample.lookAt[0] - sample.eye[0];
        const dy = sample.lookAt[1] - sample.eye[1];
        const dz = sample.lookAt[2] - sample.eye[2];
        const length = Math.hypot(dx, dy, dz);
        if (!Number.isFinite(length) || length === 0) {
            throw new Error(`ComputeRender: camera sample ${i} needs a finite, nonzero direction.`);
        }
        const lookAt: [number, number, number] = [eye[0] + dx / length, eye[1] + dy / length, eye[2] + dz / length];

        cameras.set(
            Camera.buildViewProjection({
                eye,
                lookAt,
                // A vertical view needs a horizontal up vector; a parallel one collapses lookAt.
                up: Math.hypot(dx / length, dy / length) < 1e-6 ? [0, 1, 0] : [0, 0, 1],
                fovDeg,
                aspect: 1.0,
                near,
                far,
            }),
            i * 16,
        );
    }

    return cameras;
}

/**
 * Builds camera samples for a building-window layout.
 *
 * Each window produces three samples, rotating the window normal by the fixed
 * direction offsets. Each sample references its window by session ID.
 */
function buildBuildingWindowCameraSamples({ windows, collection }: ReturnType<typeof TriangulatorBuildingWithWindows.buildWindowLayout>): CameraSample[] {
    const samples: CameraSample[] = [];

    windows.forEach((window, collectionIndex) => {
        for (const angleOffset of BUILDING_WINDOW_DIRECTION_OFFSETS) {
            const dir = rotateXY(window.normal, angleOffset);
            samples.push({
                autkId: collection.features[collectionIndex].autkId,
                eye: [...window.center],
                lookAt: [window.center[0] + dir[0], window.center[1] + dir[1], window.center[2] + dir[2]],
            });
        }
    });

    return samples;
}

/** Centers given cameras by their own positions. Their viewpoints may have no geometry. */
function eyeOrigin(samples: readonly CameraSample[]): [number, number] {
    const geometry: MultiPoint = { type: 'MultiPoint', coordinates: samples.map((sample) => sample.eye) };
    return computeOrigin({ type: 'FeatureCollection', features: [{ type: 'Feature', properties: {}, geometry }] });
}

/** Checks the caller's samples and copies them, so a later edit cannot credit a pending view to another viewpoint. */
function captureSamples(samples: readonly CameraSample[], rows: ReadonlyMap<AutkId, number>): CameraSample[] {
    return samples.map(({ autkId, eye, lookAt }, i) => {
        if (!rows.has(autkId)) {
            throw new Error(
                `ComputeRender: viewpoints.samples[${i}] has autkId ${autkId}, which no feature of viewpoints.collection has. ` +
                    'Call ensureAutkIds(collection) first and copy the autkId of a feature.',
            );
        }
        const finite = [eye, lookAt].every(point =>
            point?.length === 3 && Number.isFinite(point[0]) && Number.isFinite(point[1]) && Number.isFinite(point[2]),
        );
        if (!finite || (eye[0] === lookAt[0] && eye[1] === lookAt[1] && eye[2] === lookAt[2])) {
            throw new Error(
                `ComputeRender: viewpoints.samples[${i}] needs an eye and a lookAt of three finite coordinates each, at different points.`,
            );
        }
        return { autkId, eye: [...eye], lookAt: [...lookAt] };
    });
}

/** Rotates a vector around the Z axis in the XY plane. */
function rotateXY(vector: [number, number, number], angleDeg: number): [number, number, number] {
    const angleRad = degToRad(angleDeg);
    const cos = Math.cos(angleRad);
    const sin = Math.sin(angleRad);
    return [vector[0] * cos - vector[1] * sin, vector[0] * sin + vector[1] * cos, vector[2]];
}

/** Converts degrees to radians. */
function degToRad(value: number): number {
    return (value * Math.PI) / 180;
}
