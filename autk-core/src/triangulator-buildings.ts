import { ensureAutkIds, type AutkId } from './feature-identity';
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
import { buildBuildingCaps } from "./triangulator-roofs";
import { GeometryDiagnostics } from './utils-layer';
import { buildingFacades, buildingUnitsPerMeter } from './building-facades';
import { isBuildingCandidate } from './building-feature';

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
     * @param crs Projected CRS of XY coordinates. Omit for meter units.
     * @returns A tuple of mesh chunks and per-feature component metadata.
     * @throws If building geometries or part indices are unsupported or ambiguous.
     * Parts without height metadata are skipped (or given fallback height).
     * @example
     * const [meshes, comps] = TriangulatorBuildings.buildMesh(buildingsFC, origin);
     */
    static buildMesh(geojson: FeatureCollection<Geometry | null>, origin: number[], allowZeroHeightBuildings: boolean = false, layerId = 'buildings', crs?: string): [LayerGeometry[], LayerComponent[]] {
        const mesh: LayerGeometry[] = [];
        const { components } = TriangulatorBuildings.write(geojson, origin, allowZeroHeightBuildings, layerId, crs, mesh);
        return [mesh, components];
    }

    /** Contiguous XYZ and rebased indices. Exact shared edges within each feature
     * emit only exposed wall spans. Component counts define ranges in source order.
     * The optional callback reports triangle ranges by original feature, part and polygon.
     * Pass the projected XY CRS to convert height tags from meters to workspace units. */
    static buildPackedMesh(geojson: FeatureCollection<Geometry | null>, origin: number[], allowZeroHeightBuildings = false, layerId = 'buildings',
        onPart?: (autkId: AutkId, geometry: number, polygon: number, firstTriangle: number, triangleCount: number) => void, crs?: string) {
        return TriangulatorBuildings.write(geojson, origin, allowZeroHeightBuildings, layerId, crs, undefined, onPart);
    }

    private static write(geojson: FeatureCollection<Geometry | null>, origin: number[], allowZeroHeightBuildings: boolean,
        layerId: string, crs?: string, legacy?: LayerGeometry[], onPart?: Parameters<typeof TriangulatorBuildings.buildPackedMesh>[4]) {
        const unitsPerMeter = buildingUnitsPerMeter(crs);
        const writer = new BuildingMeshWriter(geojson.features.length, legacy);
        const comps: LayerComponent[] = [];
        const diagnostics = new GeometryDiagnostics(layerId);

        for (const feature of ensureAutkIds(geojson).features) {
            if (!isBuildingCandidate(feature)) {
                diagnostics.skip(feature.autkId, feature.geometry?.type ?? 'null geometry');
                continue;
            }
            const start = writer.points;
            const first = writer.triangles;
            for (const part of buildingFacades(feature, allowZeroHeightBuildings, diagnostics, unitsPerMeter)) {
                const startTriangle = writer.triangles;
                const flat = (part.properties?.['roof:shape'] ?? 'flat') === 'flat';
                writer.writePart(feature.autkId, part, origin, flat);
                if (!flat) {
                    const rings = part.rings.map(ring => ring.map(c => TriangulatorBuildings.toLocal(c, origin)));
                    for (const chunk of buildBuildingCaps(rings, part.base, part.height, part.properties, unitsPerMeter)) {
                        writer.append(feature.autkId, chunk.flatCoords, chunk.flatIds);
                    }
                }
                onPart?.(feature.autkId, part.geometryIndex, part.polygonIndex, startTriangle, writer.triangles - startTriangle);
            }
            comps.push({ nPoints: writer.points - start, nTriangles: writer.triangles - first,
                autkId: feature.autkId, featureId: feature.id });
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
