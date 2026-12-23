import { type AutkId, computeOrigin, indexFeatures, reprojectFeatureCollection, TriangulatorBuildings } from '@urban-toolkit/autk-core';
import type { FeatureCollection } from 'geojson';

/** Projected CRS used for ground distances in the Chicago shadow study. */
export const CHICAGO_SHADOW_CRS = 'EPSG:32616';

/**
 * Build a local metric triangle scene using the same building triangulator as Autark's renderer.
 * Missing heights are not guessed; callers must surface the number of skipped buildings.
 * Coordinates in the returned triangles are relative to `origin` in the returned CRS.
 */
export function prepareShadowScene(
    buildings: FeatureCollection,
    sourceCrs: string,
    metricCrs = CHICAGO_SHADOW_CRS,
): {
    crs: string;
    workspaceCrs: string;
    origin: [number, number];
    triangles: ShadowTriangle[];
    skippedBuildings: number;
} {
    const ids = new Set<string>();
    for (const feature of buildings.features) {
        const raw = feature.properties?.building_id ?? feature.id;
        if ((typeof raw !== 'string' && typeof raw !== 'number') || String(raw).trim() === '') {
            throw new Error('Every building requires a stable source ID.');
        }
        const id = String(raw);
        if (ids.has(id)) throw new Error(`Duplicate building source ID: ${id}.`);
        ids.add(id);
    }
    // The app identifies its shared source in setBuildings. Keep standalone input intact
    // even when the same-CRS projection would return the caller's objects unchanged.
    const projected = sourceCrs === metricCrs
        ? { ...buildings, features: buildings.features.map(feature => ({ ...feature })) }
        : reprojectFeatureCollection(buildings, sourceCrs, metricCrs);
    if (projected.features.some((feature) => feature.geometry === null)) throw new Error('Buildings require geometry.');
    const vectorBuildings = projected as FeatureCollection;
    const origin = computeOrigin(vectorBuildings);
    const byId = indexFeatures(vectorBuildings);
    const [meshes, components] = TriangulatorBuildings.buildMesh(vectorBuildings, origin);
    const triangles: ShadowTriangle[] = [];
    for (const mesh of meshes) {
        const feature = byId.get(mesh.autkId!)!;
        const sourceId = String(feature.properties?.building_id ?? feature.id);
        const indices = mesh.indices;
        if (!indices || indices.length % 3 !== 0) throw new Error(`Building ${sourceId}: invalid triangle indices.`);
        for (let i = 0; i < indices.length; i += 3) {
            const vertices = [0, 1, 2].map((offset) => {
                const index = indices[i + offset] * 3;
                return [mesh.position[index], mesh.position[index + 1], mesh.position[index + 2]] as ShadowVector;
            }) as [ShadowVector, ShadowVector, ShadowVector];
            triangles.push({ autkId: feature.autkId, sourceId, vertices });
        }
    }
    return {
        crs: metricCrs,
        workspaceCrs: sourceCrs,
        origin,
        triangles,
        skippedBuildings: components.filter((component) => component.nTriangles === 0).length,
    };
}

/** One area-weighted sample per roof or facade triangle; downward-facing undersides are omitted. */
export function sampleBuildingSurfaces(triangles: readonly ShadowTriangle[]): Array<{
    sourceId: string;
    point: ShadowVector;
    normal: ShadowVector;
    area: number;
}> {
    const samples: Array<{ sourceId: string; point: ShadowVector; normal: ShadowVector; area: number }> = [];
    for (const {
        sourceId,
        vertices: [a, b, c],
    } of triangles) {
        const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
        const v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
        const normal: ShadowVector = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
        const length = Math.hypot(...normal);
        if (length < 1e-10 || normal[2] < -1e-10) continue;
        samples.push({
            sourceId,
            point: [(a[0] + b[0] + c[0]) / 3, (a[1] + b[1] + c[1]) / 3, (a[2] + b[2] + c[2]) / 3],
            normal: [normal[0] / length, normal[1] / length, normal[2] / length],
            area: length / 2,
        });
    }
    return samples;
}

/** Local Cartesian meters, with x east, y north and z up. */
export type ShadowVector = readonly [number, number, number];

export interface ShadowTriangle {
    /** Shared building identity. Synthetic walls without a source collection may omit it. */
    autkId?: AutkId;
    /** Stable identity of the building or other shadow-casting object. */
    sourceId: string;
    vertices: readonly [ShadowVector, ShadowVector, ShadowVector];
}

export type InstantShadow = { status: 'sunlit' } | { status: 'shadow'; sourceId: string } | { status: 'no-daylight' };
