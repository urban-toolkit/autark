import { PlanarMeshWriter } from './planar-mesh-writer';
import { TriangulatorPolylines } from './triangulator-polylines';
import { lineGroups } from './line-paths';
import { DEFAULT_LINE_WIDTH, GeometryDiagnostics } from './utils-layer';
import type { FeatureCollection, Geometry } from 'geojson';
import type { LayerComponent, LayerGeometry } from './types-mesh';

/** Width-independent centerline data for shader-expanded polylines. */
export interface PolylineData {
    geometry: LayerGeometry[];
    components: LayerComponent[];
    /** Per centerline node: previous XY and next XY. Roads append left/right trim factors for default and uniform widths. */
    attributes: Float32Array;
    /** Full default width for each emitted component, in component order. */
    widths: Float32Array;
}

/** Builds centerline topology without buffering polygons or resolving visual widths. */
export class PolylineBuilder {
    /**
     * Builds local XY centerlines for LineString, MultiLineString and nested GeometryCollection.
     * Consecutive duplicate vertices are removed after float32 conversion. Invalid paths and
     * paths with fewer than two distinct points are skipped. Components retain source IDs.
     * Five vertices per node support segment quads and width-independent join triangles.
     * Pass pack=true for a single indexed mesh. Components retain feature ownership.
     * The roads role partitions overlaps and adds bevels between open paths with coincident endpoints in this layer.
     */
    static build(geojson: FeatureCollection<Geometry | null>, origin: number[], layerId = 'polylines', role: 'polylines' | 'roads' = 'polylines', pack = false): PolylineData {
        const estimate = pack ? geojson.features.length : 0;
        const writer = new PlanarMeshWriter(estimate * 30, estimate * 18);
        const geometry: LayerGeometry[] = [];
        const components: LayerComponent[] = [];
        const attributes: number[] = [];
        const componentWidths: number[] = [];
        const diagnostics = new GeometryDiagnostics(layerId);

        const roads = role === 'roads';
        const trims = new Map<number, number[]>();
        const resolveWidth = roads ? TriangulatorPolylines.resolveRoadHalfWidth : () => DEFAULT_LINE_WIDTH / 2;
        for (const { feature, featureIndex, paths, width } of lineGroups(geojson, origin, diagnostics, role, resolveWidth)) {
            let nPoints = 0;
            let nTriangles = 0;

            for (const { points, joins, startTrim, endTrim } of paths) {
                const closed = points.length > 2 && points[0][0] === points[points.length - 1][0]
                    && points[0][1] === points[points.length - 1][1];
                if (closed) { points.pop(); }
                const count = points.length;
                const extra = joins?.length ?? 0;
                const segments = closed ? count : count - 1;
                const bends = closed ? count : count - 2;
                const caps = Number(!!startTrim) + Number(!!endTrim) + extra;
                writer.reserve((count + extra) * 10, (segments + bends) * 6 + caps * 3);
                const first = writer.coordinateCount / 2;
                const firstIndex = writer.indexCount;

                for (let i = 0; i < count; i++) {
                    const current = points[i];
                    const previous = points[i === 0 ? (closed ? count - 1 : 0) : i - 1];
                    const next = points[i === count - 1 ? (closed ? 0 : i) : i + 1];
                    attributes.push(previous[0], previous[1], next[0], next[1]);
                    const trim = i === 0 ? startTrim : i === count - 1 ? endTrim : undefined;
                    // Incoming left/right, outgoing left/right, then join center.
                    // Side/role are derived from vertex_index in the shader, not stored per vertex.
                    writer.node(current[0], current[1]);
                    const base = first + i * 5;
                    if (trim) {
                        trims.set(attributes.length / 4 - 1, trim);
                        const left = base + (i === 0 ? 2 : 0);
                        writer.triangle(base + 4, left, left + 1);
                    }
                    if (closed || (i > 0 && i < count - 1)) {
                        writer.triangle(base, base + 2, base + 4);
                        writer.triangle(base + 1, base + 4, base + 3);
                    }
                    if (closed || i < count - 1) {
                        const end = first + ((i + 1) % count) * 5;
                        writer.triangle(base + 2, base + 3, end);
                        writer.triangle(base + 3, end + 1, end);
                    }
                }
                for (const { start, left, direction } of joins ?? []) {
                    const node = start ? 0 : count - 1;
                    const [x, y] = points[node];
                    const edge = first + node * 5 + (start ? 2 : 0) + (left ? 0 : 1);
                    const tip = writer.coordinateCount / 2;
                    // A virtual end node points perpendicular to the bisector. Its left
                    // vertex expands along the bisector at the current shader half-width.
                    const scale = Math.max(1, Math.abs(x), Math.abs(y));
                    attributes.push(x, y, x + direction[1] * scale, y - direction[0] * scale);
                    writer.node(x, y);
                    writer.triangle(first + node * 5 + 4, edge, tip);
                }
                nPoints += writer.coordinateCount / 2 - first;
                nTriangles += (writer.indexCount - firstIndex) / 3;
                if (!pack) {
                    const { position, indices } = writer.finish();
                    geometry.push({ position: position.slice(), indices: indices.slice(), featureIndex });
                    writer.coordinateCount = writer.indexCount = 0;
                }
            }
            if (nTriangles > 0) {
                componentWidths.push(width * 2);
                components.push({ nPoints, nTriangles, featureIndex, featureId: feature.id });
            }
        }
        if (pack && writer.coordinateCount) geometry.push(writer.finish());
        diagnostics.report();
        const widths = new Float32Array(componentWidths);
        // Keep the compact adjacency layout for layers without overlapping junctions.
        if (!trims.size) return { geometry, components, widths, attributes: new Float32Array(attributes) };
        const packed = new Float32Array(attributes.length * 2);
        for (let i = 0; i < attributes.length; i += 4) {
            for (let j = 0; j < 4; j++) packed[2 * i + j] = attributes[i + j];
        }
        for (const [node, factors] of trims) packed.set(factors, node * 8 + 4);
        return { geometry, components, widths, attributes: packed };
    }
}
