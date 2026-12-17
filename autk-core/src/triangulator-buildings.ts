/**
 * @module triangulator-buildings
 * Triangulates OSM-style building features into extruded mesh geometry.
 *
 * This module converts building `GeometryCollection` features into local-space
 * mesh chunks that can be consumed by the WebGPU layer pipeline. It aligns
 * part geometries with `feature.properties.parts`, resolves wall base and top
 * heights from common OSM tags, and delegates roof generation to
 * `triangulator-roofs`.
 */

import type { FeatureCollection, Geometry } from 'geojson';
import { LayerComponent, LayerGeometry } from "./types-mesh";

import { BuildingMeshWriter } from './building-mesh-writer';
import { buildBuildingPartMesh } from "./triangulator-roofs";
import { GeometryDiagnostics } from './utils-layer';
import { buildingPolygons, isBuildingCandidate, resolveBuildingParts } from './building-feature';

/**
 * Builds extruded mesh geometry for OSM-style buildings.
 *
 * Each feature contains original component geometries associated with
 * `properties.parts[].geometryIndex`.
 * Parts inherit building attributes and override them individually. For every supported part
 * geometry, the triangulator converts world coordinates into local XY space,
 * resolves wall heights from part metadata, and emits mesh chunks with feature
 * component counts. Roof geometry is delegated to `triangulator-roofs`.
 *
 * @example
 * const [mesh, components] = TriangulatorBuildings.buildMesh(buildings, origin);
 */
export class TriangulatorBuildings {
    /**
     * Builds extruded building geometry for an OSM-style building collection.
     *
     * @param geojson Source building feature collection.
     * @param origin World-space origin used to convert coordinates into local XY space.
     * @param allowZeroHeightBuildings When `true`, parts with missing height tags get a random fallback height.
     * Explicit zero or invalid height tags are never replaced by that fallback.
     * @returns A tuple of mesh chunks and per-feature component metadata.
     * @throws If building geometries or part indices are unsupported or ambiguous.
     * Parts without height metadata are skipped (or given fallback height).
     * @example
     * const [meshes, comps] = TriangulatorBuildings.buildMesh(buildingsFC, origin);
     */
    static buildMesh(geojson: FeatureCollection<Geometry | null>, origin: number[], allowZeroHeightBuildings: boolean = false, layerId = 'buildings'): [LayerGeometry[], LayerComponent[]] {
        const mesh: LayerGeometry[] = [];
        const { components } = TriangulatorBuildings.write(geojson, origin, allowZeroHeightBuildings, layerId, mesh);
        return [mesh, components];
    }

    /** Contiguous XYZ and rebased indices. Component counts define ranges in source order. */
    static buildPackedMesh(geojson: FeatureCollection<Geometry | null>, origin: number[], allowZeroHeightBuildings = false, layerId = 'buildings') {
        return TriangulatorBuildings.write(geojson, origin, allowZeroHeightBuildings, layerId);
    }

    private static write(geojson: FeatureCollection<Geometry | null>, origin: number[], allowZeroHeightBuildings: boolean,
        layerId: string, legacy?: LayerGeometry[]) {
        const writer = new BuildingMeshWriter(geojson.features.length, legacy);
        const comps: LayerComponent[] = [];
        const diagnostics = new GeometryDiagnostics(layerId);

        for (let fId = 0; fId < geojson.features.length; fId++) {
            const feature = geojson.features[fId];
            if (!isBuildingCandidate(feature)) {
                diagnostics.skip(fId, feature.geometry?.type ?? 'null geometry');
                continue;
            }
            const parts = resolveBuildingParts(feature);

            const start = writer.points;
            const first = writer.triangles;

            for (const part of parts) {
                const { wall, baseMeters } = part;
                const topMeters = wall.status === 'valid' ? wall.topMeters
                    : wall.status === 'missing' && allowZeroHeightBuildings ? (3 + 4 * Math.random()) * 3.4 : undefined;
                if (topMeters === undefined || topMeters <= baseMeters) {
                    diagnostics.skip(fId, wall.status === 'missing' ? 'missing building height' : 'invalid building height');
                    continue;
                }

                for (const polygon of buildingPolygons(part.geometry)) {
                    if (!polygon[0] || polygon[0].length < 3) continue;
                    if ((part.properties?.['roof:shape'] ?? 'flat') === 'flat') {
                        writer.flat(fId, polygon, origin, baseMeters, topMeters);
                    } else {
                        const rings = polygon.map(ring => ring.map(c => TriangulatorBuildings.toLocal(c, origin)));
                        for (const chunk of buildBuildingPartMesh(rings, baseMeters, topMeters, part.properties)) {
                            writer.append(fId, chunk.flatCoords, chunk.flatIds);
                        }
                    }
                }
            }
            comps.push({ nPoints: writer.points - start, nTriangles: writer.triangles - first,
                featureIndex: fId, featureId: feature.id });
        }

        diagnostics.report();
        return { geometry: writer.geometry(), components: comps };
    }

    /**
     * Converts a world-space coordinate into local planar coordinates.
     *
     * @param coord World-space coordinate with at least XY components.
     * @param origin World-space origin used as the local offset basis.
     * @returns Local planar coordinate `[x, y]` relative to `origin`.
     * @throws Never throws.
     */
    private static toLocal(coord: number[], origin: number[]): [number, number] {
        return [coord[0] - origin[0], coord[1] - origin[1]];
    }
}
