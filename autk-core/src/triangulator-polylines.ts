import { DEFAULT_LINE_WIDTH, GeometryDiagnostics } from './utils-layer';
import { Geometry, FeatureCollection, Feature, LineString, MultiLineString } from 'geojson';

import { LayerGeometry, LayerComponent } from './types-mesh';

import { localLinePath, offsetPolyline } from './utils-geometry';
import { lineGroups, type LinePath } from './line-paths';
import earcut from 'earcut';

function bufferPath({ points, joins, startTrim, endTrim }: LinePath, offset: number) {
    const polygon = offsetPolyline(points, offset);
    if (polygon.length < 4) return [];
    const caps: number[][] = [];
    for (const start of [true, false]) {
        const trim = start ? startTrim : endTrim;
        if (!trim) continue;
        const node = start ? 0 : points.length - 1;
        const [x, y] = points[node];
        const [nx, ny] = points[start ? 1 : node - 1];
        const length = Math.hypot(nx - x, ny - y);
        const right = 2 * points.length - 1 - node;
        for (const [side, edge] of [node, right].entries()) {
            // Two junctions may share a short segment. Never invert its quad.
            const fraction = Math.min(0.5, trim[side] * offset / length);
            polygon[edge][0] += (nx - x) * fraction;
            polygon[edge][1] += (ny - y) * fraction;
        }
        caps.push([x, y, node, right]);
    }
    // offsetPolyline closes the ring with a copy of its first vertex.
    if (startTrim) polygon[polygon.length - 1] = polygon[0];
    const flatCoords = polygon.flat();
    const flatIds = earcut(flatCoords);
    for (const [x, y, left, right] of caps) {
        flatIds.push(flatCoords.length / 2, left, right);
        flatCoords.push(x, y);
    }
    // The buffer runs forward along the left side, then back along the right.
    for (const { start, left, direction } of joins ?? []) {
        const node = start ? 0 : points.length - 1;
        const edge = left ? node : 2 * points.length - 1 - node;
        const [x, y] = points[node];
        const center = flatCoords.length / 2;
        flatCoords.push(x, y, x + direction[0] * offset, y + direction[1] * offset);
        flatIds.push(center, edge, center + 1);
    }
    return [{ flatCoords, flatIds }];
}


/**
 * @module triangulator-polylines
 * Polyline triangulation helpers for GeoJSON line geometries.
 *
 * This module converts `LineString`, `MultiLineString`, and supported
 * `GeometryCollection` children into closed buffered polygons in local planar
 * coordinates, then triangulates the resulting rings with `earcut` for mesh
 * rendering.
 */
export class TriangulatorPolylines {
    /** Default half-width, in local planar units, used when buffering source polylines. */
    static offset: number = DEFAULT_LINE_WIDTH / 2;

    /** OSM road half-widths, in local planar units, keyed by normalized `highway` tag value. */
    static readonly ROAD_HALF_WIDTH_BY_HIGHWAY: Record<string, number> = {
        motorway: 10,
        motorway_link: 3.5,
        trunk: 8,
        trunk_link: 3.5,
        primary: 6,
        primary_link: 3,
        secondary: 5,
        secondary_link: 2.5,
        tertiary: 4,
        tertiary_link: 2,
        unclassified: 3.5,
        residential: 3.5,
        service: 2.5,
        living_street: 2.5,
        road: 3.5,
        track: 1.5,
        path: 0.75,
    };

    /** Default road half-width used when no known `highway` tag value is available. */
    static readonly DEFAULT_ROAD_HALF_WIDTH: number = 3.5;

    /** Optional callback used to resolve a per-feature polyline half-width. */
    static readonly defaultOffsetResolver = (_feature: Feature, _featureIndex: number): number => TriangulatorPolylines.offset;

    /**
     * Builds triangulated polyline geometry for a GeoJSON feature collection.
     *
     * @param geojson Source feature collection containing polyline geometries.
     * @param origin World-space origin subtracted before converting to local planar space.
     * @param resolveOffset Optional per-feature half-width resolver.
     * @param layerId Name used in skipped geometry warnings.
     * @param role The roads role joins open paths at shared endpoints within the layer.
     * @returns A tuple of triangulated geometry chunks and per-feature component metadata.
     * @throws Never throws. Unsupported or degenerate features are skipped.
     * @example
     * const [meshes, comps] = TriangulatorPolylines.buildMesh(lineFC, origin);
     */
    static buildMesh(
        geojson: FeatureCollection<Geometry | null>,
        origin: number[],
        resolveOffset: (feature: Feature, featureIndex: number) => number = TriangulatorPolylines.defaultOffsetResolver,
        layerId = 'polylines',
        role: 'polylines' | 'roads' = 'polylines',
    ): [LayerGeometry[], LayerComponent[]] {
        const diagnostics = new GeometryDiagnostics(layerId);
        const mesh: LayerGeometry[] = [];
        const comps: LayerComponent[] = [];

        const resolveWidth = (feature: Feature, index: number) => {
            const width = resolveOffset(feature, index);
            return Number.isFinite(width) && width > 0 ? width : TriangulatorPolylines.offset;
        };
        for (const { feature, featureIndex: fId, paths, width: offset } of lineGroups(geojson, origin, diagnostics, role, resolveWidth)) {
            const meshes = paths.flatMap(path => bufferPath(path, offset));
            let nPoints = 0;
            let nTriangles = 0;

            for (const triangulation of meshes) {
                if (!triangulation.flatIds.length) diagnostics.skip(fId, 'degenerate geometry');
                mesh.push({ 
                    position: new Float32Array(triangulation.flatCoords), 
                    indices: new Uint32Array(triangulation.flatIds),
                    featureIndex: fId,
                });
                nPoints += triangulation.flatCoords.length / 2;
                nTriangles += triangulation.flatIds.length / 3;
            }
            comps.push({ nPoints, nTriangles, featureIndex: fId, featureId: feature.id });
        }
        diagnostics.report();
        return [mesh, comps];
    }

    /**
     * Converts a single `LineString` feature into triangulated polyline mesh data.
     *
     * @param feature Source feature with `LineString` geometry.
     * @param origin World-space origin subtracted before buffering.
     * @param offset Polyline half-width used for planar buffering.
     * @returns One triangulated polygon mesh, or an empty array when buffering fails.
     * @throws Never throws. Degenerate buffers return an empty array.
     * @example
     * const [mesh] = TriangulatorPolylines.lineStringToPolyline(feature, origin, 5);
     */
    static lineStringToPolyline(feature: Feature, origin: number[], offset: number): { flatCoords: number[], flatIds: number[] }[] {
        const base = <LineString>feature.geometry;
        return bufferPath({ points: localLinePath(base.coordinates, origin) }, offset);
    }

    /**
     * Converts a `MultiLineString` feature into triangulated polyline meshes.
     *
     * @param feature Source feature with `MultiLineString` geometry.
     * @param origin World-space origin subtracted before buffering.
     * @param offset Polyline half-width used for planar buffering.
     * @returns Triangulated meshes for each valid buffered line string.
     * @throws Never throws. Invalid buffered lines are silently ignored.
     * @example
     * const meshes = TriangulatorPolylines.multiLineStringToPolyline(feature, origin, 5);
     */
    static multiLineStringToPolyline(feature: Feature, origin: number[], offset: number): { flatCoords: number[], flatIds: number[] }[] {
        const { coordinates } = <MultiLineString>feature.geometry;

        return coordinates.flatMap(line => bufferPath({ points: localLinePath(line, origin) }, offset));
    }

    /**
     * Flattens supported children of a `GeometryCollection` into polyline meshes.
     *
     * @param feature Source feature with `GeometryCollection` geometry.
     * @param origin World-space origin subtracted before buffering.
     * @param offset Polyline half-width used for planar buffering.
     * @param featureIndex Index of the parent feature in the source collection.
     * @returns Triangulated meshes for all supported child geometries.
     * @throws Never throws. Unsupported children are skipped with a console warning.
     * @example
     * const meshes = TriangulatorPolylines.geometryCollectionToPolyline(feature, origin, 5, 0);
     */
    static geometryCollectionToPolyline(feature: Feature, origin: number[], offset: number, featureIndex: number, diagnostics = new GeometryDiagnostics('polylines')): { flatCoords: number[], flatIds: number[] }[] {
        const meshes = [];
        for (const geom of diagnostics.leaves(feature.geometry, featureIndex, 'polylines')) {
            const syntheticFeature = { ...feature, geometry: geom } as Feature;
            if (geom.type === 'LineString') {
                meshes.push(...TriangulatorPolylines.lineStringToPolyline(syntheticFeature, origin, offset));
            } else if (geom.type === 'MultiLineString') {
                meshes.push(...TriangulatorPolylines.multiLineStringToPolyline(syntheticFeature, origin, offset));
            }
        }
        return meshes;
    }

    /**
     * Resolves a road polyline half-width from OSM `highway` tag semantics.
     *
     * @param feature Source road feature with `highway` property.
     * @returns Polyline half-width in local planar units.
     * @throws Never throws. Falls back to `DEFAULT_ROAD_HALF_WIDTH`.
     * @example
     * const hw = TriangulatorPolylines.resolveRoadHalfWidth(roadFeature);
     * // hw → 10 for motorway, 6 for primary, 3.5 for unknown
     */
    static resolveRoadHalfWidth(feature: Feature): number {
        const highway = TriangulatorPolylines.normalizeRoadHighwayValue(feature.properties?.highway);
        return highway
            ? (TriangulatorPolylines.ROAD_HALF_WIDTH_BY_HIGHWAY[highway] ?? TriangulatorPolylines.DEFAULT_ROAD_HALF_WIDTH)
            : TriangulatorPolylines.DEFAULT_ROAD_HALF_WIDTH;
    }

    /**
     * Normalizes an OSM `highway` tag value for road-width lookup.
     *
     * @param highway Raw `highway` property value (string, semicolon-delimited, or array).
     * @returns Normalized highway token, or `null` when unavailable.
     * @throws Never throws.
     * @example
     * TriangulatorPolylines.normalizeRoadHighwayValue('motorway');  // 'motorway'
     * TriangulatorPolylines.normalizeRoadHighwayValue('primary;secondary');  // 'primary'
     */
    static normalizeRoadHighwayValue(highway: unknown): string | null {
        const values = Array.isArray(highway)
            ? highway
            : typeof highway === 'string'
                ? highway.split(';')
                : [];

        for (const value of values) {
            if (typeof value !== 'string') {
                continue;
            }

            const normalized = value.trim().toLowerCase();
            if (normalized.length > 0) {
                return normalized;
            }
        }

        return null;
    }

}
