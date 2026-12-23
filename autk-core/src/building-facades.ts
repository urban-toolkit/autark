import type { AutkId } from './feature-identity';
import type { Feature, Geometry, GeoJsonProperties } from 'geojson';
import { buildingPolygons, resolveBuildingParts } from './building-feature';
import type { GeometryDiagnostics } from './utils-layer';
import { crsMetresPerUnit } from './crs';

/** OSM wall and roof tags use meters. Preserve meter heights when no linear CRS is supplied. */
export function buildingUnitsPerMeter(crs?: string): number {
    if (crs === undefined) return 1;
    const meters = crsMetresPerUnit(crs);
    if (meters === null) return 1;
    if (!(meters > 0 && Number.isFinite(meters))) throw new Error('Invalid building CRS linear unit.');
    return 1 / meters;
}

export type WallSpan = { bottom: number; top: number };

export interface Footprint {
    rings: number[][][];
    geometryIndex: number;
    polygonIndex: number;
    properties: GeoJsonProperties;
    height: number;
    base: number;
    // Original ring and edge offsets. An absent entry means full height, [] means internal.
    exposed?: WallSpan[][][];
}

/** Use a nearby origin so small footprints at large projected coordinates retain their winding. */
export function wallOrientation(ring: number[][], ringIndex: number): number {
    let area = 0;
    for (let i = 1; i + 1 < ring.length; i++) {
        const a = ring[i], b = ring[i + 1], o = ring[0];
        area += (a[0] - o[0]) * (b[1] - o[1]) - (b[0] - o[0]) * (a[1] - o[1]);
    }
    return (area >= 0 ? 1 : -1) * (ringIndex ? -1 : 1);
}

type Edge = {
    part: Footprint;
    ring: number;
    index: number;
    side: number;
    first: number[];
    last: number[];
};

function compareEdges(a: Edge, b: Edge) {
    return a.first[0] - b.first[0] || a.first[1] - b.first[1]
        || a.last[0] - b.last[0] || a.last[1] - b.last[1];
}

/** Split at every elevation change. A band is external only when occupied on one side. */
function resolveEdge(edges: Edge[]) {
    // Prefer the lowest base, then the highest top. Contained duplicates cannot
    // split a longer wall when the source part order changes.
    edges.sort((a, b) => a.part.base - b.part.base || b.part.height - a.part.height);
    const levels = edges.flatMap(({ part }) => [part.base, part.height]).sort((a, b) => a - b);
    for (const { part, ring, index } of edges) {
        const exposed = part.exposed ??= [];
        (exposed[ring] ??= [])[index] = [];
    }
    for (let i = 1; i < levels.length; i++) {
        const bottom = levels[i - 1], top = levels[i];
        if (bottom === top) continue;
        let owner: Edge | undefined;
        for (const edge of edges) {
            if (edge.part.base >= top || edge.part.height <= bottom) continue;
            if (!owner) owner = edge;
            else if (owner.side !== edge.side) {
                owner = undefined;
                break;
            }
        }
        if (!owner) continue;
        const spans = owner.part.exposed![owner.ring][owner.index];
        const last = spans[spans.length - 1];
        if (last?.top === bottom) last.top = top;
        else spans.push({ bottom, top });
    }
}

function matchEdges(parts: Footprint[]) {
    const edges: Edge[] = [];
    for (const part of parts) {
        part.rings.forEach((points, ring) => {
            const orientation = wallOrientation(points, ring);
            for (let index = 0; index < points.length; index++) {
                const a = points[index], b = points[(index + 1) % points.length];
                if (a[0] === b[0] && a[1] === b[1]) continue;
                const forward = a[0] < b[0] || (a[0] === b[0] && a[1] < b[1]);
                edges.push({ part, ring, index, side: forward ? orientation : -orientation,
                    first: forward ? a : b, last: forward ? b : a });
            }
        });
    }
    // Stable sort keeps source order for exact XY matches without serializing coordinates.
    edges.sort(compareEdges);
    for (let i = 0; i < edges.length;) {
        let end = i + 1;
        while (end < edges.length && compareEdges(edges[i], edges[end]) === 0) end++;
        if (edges[i].part !== edges[end - 1].part) resolveEdge(edges.slice(i, end));
        i = end;
    }
}

/** Resolve each feature in isolation, before translation or float32 conversion. */
export function buildingFootprints(feature: Feature<Geometry | null> & { autkId: AutkId }, estimateMissing = false,
    diagnostics?: GeometryDiagnostics, unitsPerMeter = 1): Footprint[] {
    const result: Footprint[] = [];
    for (const part of resolveBuildingParts(feature)) {
        const { wall, baseMeters: base, geometryIndex, properties } = part;
        const height = wall.status === 'valid' ? wall.topMeters
            : wall.status === 'missing' && estimateMissing ? (3 + 4 * Math.random()) * 3.4 : undefined;
        if (height === undefined || height <= base) {
            diagnostics?.skip(feature.autkId, wall.status === 'missing' ? 'missing building height' : 'invalid building height');
            continue;
        }
        const polygons = buildingPolygons(part.geometry);
        for (let polygonIndex = 0; polygonIndex < polygons.length; polygonIndex++) {
            const rings = polygons[polygonIndex];
            if (rings[0]?.length >= 3) result.push({ rings, geometryIndex, polygonIndex, properties, height: height * unitsPerMeter, base: base * unitsPerMeter });
        }
    }
    return result;
}

/** Single polygons need no edge index. */
export function buildingFacades(feature: Feature<Geometry | null> & { autkId: AutkId }, estimateMissing = false,
    diagnostics?: GeometryDiagnostics, unitsPerMeter = 1) {
    const result = buildingFootprints(feature, estimateMissing, diagnostics, unitsPerMeter);
    if (result.length > 1) matchEdges(result);
    return result;
}
