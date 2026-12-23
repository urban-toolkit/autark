import { ensureAutkIds } from './feature-identity';
/**
 * @module triangulator-points
 * Point geometry helpers for GeoJSON features.
 *
 * This module converts point-bearing GeoJSON into packed point-instance
 * centers for sprite-style rendering in `autk-map`.
 *
 * Coordinates are always shifted into local space using the shared origin.
 */

import pointShader from './shaders/point-expansion.wgsl?raw';
import { GeometryDiagnostics } from './utils-layer';
import {
    FeatureCollection,
    Geometry
} from 'geojson';

import { LayerComponent } from './types-mesh';

export interface PointInstancesData {
    instances: Float32Array;
    components: LayerComponent[];
}

/**
 * Converts point-based GeoJSON features into packed point instances.
 *
 * The class walks a feature collection in order and supports `Point`,
 * `MultiPoint`, and point-bearing `GeometryCollection` geometries while
 * skipping unsupported features with a warning.
 */
export class TriangulatorPoints {
    /** Unit quad shared by display and picking. Scale in workspace units in the vertex shader. */
    static readonly quad = new Float32Array([-1, -1, 1, -1, 1, 1, -1, 1]);
    static readonly indices = new Uint32Array([0, 1, 2, 0, 2, 3]);
    static readonly expansionWGSL: string = pointShader;

    /**
     * Builds point-instance data for a feature collection.
     *
     * @param geojson - Source feature collection containing point geometries.
     * @param origin - World-space origin used to convert coordinates into local XY space.
     * @returns Packed instance centers and per-feature component metadata.
     * @throws Never throws. Unsupported features are skipped with a console warning.
     */
    static buildInstances(geojson: FeatureCollection<Geometry | null>, origin: number[], layerId = 'points'): PointInstancesData {
        const instances: number[] = [];
        const components: LayerComponent[] = [];

        const diagnostics = new GeometryDiagnostics(layerId);
        for (const feature of ensureAutkIds(geojson).features) {
            const before = instances.length / 2;
            for (const geom of diagnostics.leaves(feature.geometry, feature.autkId, 'points')) {
                if (geom.type === 'Point') {
                    this.pushPointInstance(instances, geom.coordinates, origin);
                } else if (geom.type === 'MultiPoint') {
                    for (const coordinates of geom.coordinates) this.pushPointInstance(instances, coordinates, origin);
                }
            }
            const instanceCount = instances.length / 2 - before;
            if (instanceCount === 0) {
                continue;
            }

            components.push({
                nPoints: instanceCount,
                nTriangles: instanceCount * 2,
                autkId: feature.autkId,
                featureId: feature.id,
            });
        }

        diagnostics.report();
        return {
            instances: new Float32Array(instances),
            components,
        };
    }


    /** Appends one point instance center in local coordinates. */
    private static pushPointInstance(instances: number[], coordinates: number[], origin: number[]): void {
        if (coordinates.length < 2) {
            return;
        }
        instances.push(coordinates[0] - origin[0], coordinates[1] - origin[1]);
    }
}
