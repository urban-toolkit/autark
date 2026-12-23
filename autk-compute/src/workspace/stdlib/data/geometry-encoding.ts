import { validateGeometry } from '@urban-toolkit/autk-core';
import type { Feature, Geometry, Position } from 'geojson';

/** Pack the feature count, one root index per feature, then preorder nodes (kind, point start, point end, subtree end). */
export function packGeometry(features: readonly Feature<Geometry | null>[], strict = false) {
    const roots: number[] = [];
    const nodes: number[] = [];
    const points: number[] = [];

    function finite(value: number) {
        return Number.isFinite(value) && Number.isFinite(Math.fround(value));
    }

    function append(kind: number, positions: readonly Position[] = [], children?: () => void): void {
        const offset = nodes.length;
        const start = points.length / 4;
        nodes.push(kind, start, 0, 0);
        for (const position of positions) {
            const [x, y, z] = position;
            // Structured fields must round-trip. Legacy feature shaders consume only XYZ.
            if (
                strict &&
                ((position.length !== 2 && position.length !== 3) ||
                    !finite(x) ||
                    !finite(y) ||
                    (position.length === 3 && !finite(z)))
            )
                throw new Error('Expected finite 2D or 3D geometry coordinates.');
            points.push(x, y, z ?? 0, z === undefined ? 2 : 3);
        }
        children?.();
        nodes[offset + 2] = points.length / 4;
        nodes[offset + 3] = nodes.length / 4;
    }

    function visit(geometry: Geometry | null): void {
        if (!geometry) {
            append(0);
            return;
        }
        switch (geometry.type) {
            case 'Point':
                append(1, geometry.coordinates.length ? [geometry.coordinates] : []);
                break;
            case 'MultiPoint':
                append(2, geometry.coordinates);
                break;
            case 'LineString':
                append(3, geometry.coordinates);
                break;
            case 'MultiLineString':
                append(4, [], () => geometry.coordinates.forEach((line) => append(3, line)));
                break;
            case 'Polygon':
                append(5, [], () => geometry.coordinates.forEach((ring) => append(8, ring)));
                break;
            case 'MultiPolygon':
                append(6, [], () =>
                    geometry.coordinates.forEach((coordinates) => visit({ type: 'Polygon', coordinates })),
                );
                break;
            case 'GeometryCollection':
                append(7, [], () => geometry.geometries.forEach(visit));
                break;
        }
    }

    for (const feature of features) {
        validateGeometry(feature.geometry, roots.length);
        roots.push(nodes.length / 4);
        visit(feature.geometry);
    }
    const topology = new Uint32Array(1 + roots.length + nodes.length);
    topology[0] = roots.length;
    topology.set(roots, 1);
    topology.set(nodes, 1 + roots.length);
    // WebGPU requires a physical element even if all feature geometries are empty.
    return { topology, points: points.length ? new Float32Array(points) : new Float32Array(4) };
}

/** Decode preorder nodes only at the explicit host boundary. Validate shader-produced ranges before traversal. */
export function unpackGeometry(topology: Uint32Array, points: Float32Array, count: number): (Geometry | null)[] {
    const base = 1 + count;
    const nodes = (topology.length - base) / 4;
    let node = 0;
    let point = 0;
    function check(valid: boolean) {
        if (!valid) throw new Error('Invalid packed geometry.');
    }
    check(topology[0] === count && Number.isInteger(nodes) && nodes >= count && points.every(Number.isFinite));
    function visit(limit: number, depth: number, expected?: number): Geometry | null {
        check(node < limit && depth < 256);
        const index = base + 4 * node++;
        const kind = topology[index];
        const end = topology[index + 2];
        const next = topology[index + 3];
        check(expected === undefined ? kind <= 7 && (depth === 0 || kind !== 0) : kind === expected);
        check(
            topology[index + 1] === point && end >= point && end <= points.length / 4 && next >= node && next <= limit,
        );
        function children<T extends Geometry>(childKind?: number) {
            const parts: T[] = [];
            while (node < next) parts.push(visit(next, depth + 1, childKind) as T);
            check(point === end);
            return parts;
        }
        switch (kind) {
            case 4:
                return {
                    type: 'MultiLineString',
                    coordinates: children<GeoJSON.LineString>(3).map((g) => g.coordinates),
                };
            case 5:
                return { type: 'Polygon', coordinates: children<GeoJSON.LineString>(8).map((g) => g.coordinates) };
            case 6:
                return { type: 'MultiPolygon', coordinates: children<GeoJSON.Polygon>(5).map((g) => g.coordinates) };
            case 7:
                return { type: 'GeometryCollection', geometries: children() };
        }
        check(node === next);
        if (kind === 0) {
            check(point === end);
            return null;
        }
        if (kind === 1) check(end - point <= 1);
        const coordinates: Position[] = [];
        while (point < end) {
            const i = 4 * point++;
            const dim = points[i + 3];
            check(dim === 2 || dim === 3);
            coordinates.push(Array.from(points.subarray(i, i + dim)));
        }
        if (kind === 1) return { type: 'Point', coordinates: coordinates[0] ?? [] };
        return { type: kind === 2 ? 'MultiPoint' : 'LineString', coordinates };
    }
    const features = Array.from({ length: count }, (_, i) => {
        check(topology[1 + i] === node);
        return visit(nodes, 0);
    });
    check(node === nodes && Math.max(point, 1) * 4 === points.length);
    return features;
}
