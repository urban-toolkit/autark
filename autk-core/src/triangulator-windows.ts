/**
 * @module triangulator-windows
 * Procedural roofs and facade windows on original building parts, without convex hulls.
 */
import { Feature, FeatureCollection, GeoJsonProperties, Geometry, Point } from 'geojson';
import { LayerComponent, LayerGeometry } from './types-mesh';
import { normalizeRing } from './utils-geometry';
import { buildingFacades, buildingFootprints, buildingUnitsPerMeter, wallOrientation } from './building-facades';
import { resolveBuildingParts } from './building-feature';
import { allocateFeatureId, FeatureIndex, type AutkId } from './feature-identity';
import { flatRoof } from './triangulator-roofs';

const BUILDING_WINDOW_TARGET_SPACING_METERS = 6;

/** Metadata for one facade window, associated with its original building component. */
export interface BuildingWindowLayoutEntry {
    windowId: string;
    /** Parent identity across reordered subsets of the source collection. */
    sourceAutkId: AutkId;
    /** Parent position in this mesh input. */
    sourceFeatureIndex: number;
    geometryIndex: number;
    polygonIndex: number;
    ringIndex: number;
    edgeIndex: number;
    floorIndex: number;
    windowIndex: number;
    center: [number, number, number];
    normal: [number, number, number];
    width: number;
    height: number;
    buildingHeight: number;
}

export interface BuildingWindowLayoutResult {
    collection: Omit<FeatureCollection<Point>, 'features'> & { features: Array<Feature<Point> & { autkId: AutkId }> };
    windows: BuildingWindowLayoutEntry[];
}

/** Generates per-part roofs and windows while retaining one source feature identity. */
export class TriangulatorBuildingWithWindows {
    /**
     * Triangulates flat roofs (including holes) and facade windows on original parts.
     * @param crs Projected XY CRS for elevation and window spacing. Defaults to meter units.
     * @throws If building geometry or part metadata is ambiguous or unsupported.
     */
    static buildMesh(geojson: FeatureCollection<Geometry | null>, origin: number[], floors: number, crs?: string): [LayerGeometry[], LayerComponent[]] {
        const unitsPerMeter = buildingUnitsPerMeter(crs);
        const geometry: LayerGeometry[] = [];
        const components: LayerComponent[] = [];
        for (let featureIndex = 0; featureIndex < geojson.features.length; featureIndex++) {
            const feature = geojson.features[featureIndex];
            for (const part of buildingFootprints(feature, false, undefined, featureIndex, unitsPerMeter)) {
                const rings = part.rings.map(ring => ring.map(p => [p[0] - origin[0], p[1] - origin[1]] as [number, number]));
                const roof = flatRoof(rings, part.height);
                geometry.push({ position: new Float32Array(roof.flatCoords), indices: new Uint32Array(roof.flatIds), featureIndex });
                components.push({ nPoints: roof.flatCoords.length / 3, nTriangles: roof.flatIds.length / 3,
                    featureIndex, featureId: feature.id });
            }
        }

        const layout = this.buildWindowLayout(geojson, floors, crs);
        for (const window of layout.windows) {
            const tangent = [-window.normal[1], window.normal[0]];
            const halfWidth = window.width * 0.5;
            const halfHeight = window.height * 0.5;
            const position = new Float32Array([
                window.center[0] - tangent[0] * halfWidth - origin[0], window.center[1] - tangent[1] * halfWidth - origin[1], window.center[2] - halfHeight,
                window.center[0] + tangent[0] * halfWidth - origin[0], window.center[1] + tangent[1] * halfWidth - origin[1], window.center[2] - halfHeight,
                window.center[0] + tangent[0] * halfWidth - origin[0], window.center[1] + tangent[1] * halfWidth - origin[1], window.center[2] + halfHeight,
                window.center[0] - tangent[0] * halfWidth - origin[0], window.center[1] - tangent[1] * halfWidth - origin[1], window.center[2] + halfHeight,
            ]);
            geometry.push({ position, indices: new Uint32Array([0, 1, 2, 0, 2, 3]), featureIndex: window.sourceFeatureIndex });
            components.push({ nPoints: 4, nTriangles: 2, featureIndex: window.sourceFeatureIndex, featureId: window.windowId });
        }
        return [geometry, components];
    }

    /**
     * Places windows on original outer and courtyard rings, at each part's height/base.
     * Hidden floor bands are omitted. Additional exposed strips on the same floor
     * append a fragment number to the original component/ring/window ID.
     * @param crs Projected XY CRS for elevation and window spacing. Defaults to meter units.
     * @throws If building geometry or part metadata is ambiguous or unsupported.
     */
    static buildWindowLayout(source: FeatureCollection<Geometry | null>, floors: number, crs?: string): BuildingWindowLayoutResult {
        if (!Number.isFinite(floors)) throw new Error('Window floors must be finite');
        const unitsPerMeter = buildingUnitsPerMeter(crs);
        const safeFloors = Math.max(1, Math.floor(floors));
        const parents = new FeatureIndex(source);
        const features: Array<Feature<Point> & { autkId: AutkId }> = [];
        const windows: BuildingWindowLayoutEntry[] = [];
        source.features.forEach((feature, sourceFeatureIndex) => {
            const sourceAutkId = parents.idAt(sourceFeatureIndex)!;
            for (const part of buildingFacades(feature, false, undefined, sourceFeatureIndex, unitsPerMeter)) {
                const floorHeight = (part.height - part.base) / safeFloors;
                part.rings.forEach((rawRing, ringIndex) => {
                    const ring = normalizeRing(rawRing);
                    const orientation = wallOrientation(ring, ringIndex);
                    for (let edgeIndex = 0; edgeIndex < ring.length; edgeIndex++) {
                        const start = ring[edgeIndex];
                        const end = ring[(edgeIndex + 1) % ring.length];
                        const dx = end[0] - start[0];
                        const dy = end[1] - start[1];
                        const length = Math.hypot(dx, dy);
                        if (length < 1e-6) continue;
                        const dirX = dx / length;
                        const dirY = dy / length;
                        const normal: [number, number, number] = [orientation * dirY, -orientation * dirX, 0];
                        const windowsOnEdge = Math.max(1, Math.floor(length / (BUILDING_WINDOW_TARGET_SPACING_METERS * unitsPerMeter)));
                        const edgeStep = length / windowsOnEdge;
                        const spans = part.exposed?.[ringIndex]?.[edgeIndex];
                        if (spans && !spans.length) continue;
                        for (let floorIndex = 0; floorIndex < safeFloors; floorIndex++) {
                            const low = part.base + floorIndex * floorHeight;
                            const high = floorIndex + 1 === safeFloors ? part.height : part.base + (floorIndex + 1) * floorHeight;
                            let fragment = 0;
                            for (let i = 0; i < (spans?.length ?? 1); i++) {
                                const bottom = spans ? Math.max(low, spans[i].bottom) : low;
                                const top = spans ? Math.min(high, spans[i].top) : high;
                                if (top <= bottom) continue;
                                const visibleHeight = spans ? top - bottom : floorHeight;
                                const centerZ = spans ? bottom + visibleHeight / 2 : part.base + (floorIndex + 0.5) * floorHeight;
                                const suffix = fragment ? `:${fragment}` : '';
                                fragment++;
                                for (let windowIndex = 0; windowIndex < windowsOnEdge; windowIndex++) {
                                    const distance = edgeStep * (windowIndex + 0.5);
                                    const center: [number, number, number] = [start[0] + dirX * distance, start[1] + dirY * distance,
                                        centerZ];
                                    const windowId = `${sourceFeatureIndex}:${part.geometryIndex}:${part.polygonIndex}:${ringIndex}:${edgeIndex}:${floorIndex}:${windowIndex}${suffix}`;
                                    const entry: BuildingWindowLayoutEntry = {
                                        windowId, sourceAutkId, sourceFeatureIndex, geometryIndex: part.geometryIndex, polygonIndex: part.polygonIndex,
                                        ringIndex, edgeIndex, floorIndex, windowIndex, center, normal,
                                        width: edgeStep, height: visibleHeight, buildingHeight: part.height,
                                    };
                                    windows.push(entry);
                                    features.push({ type: 'Feature', autkId: allocateFeatureId(), id: windowId, geometry: { type: 'Point', coordinates: center }, properties: { ...entry } });
                                }
                            }
                        }
                    }
                });
            }
        });
        return { collection: { type: 'FeatureCollection', features }, windows };
    }

    /** Maximum valid wall top in meters, or zero when there are no walls. */
    static resolveHeight(feature: Feature<Geometry | null, GeoJsonProperties>): number {
        return resolveBuildingParts(feature).reduce((top, { wall }) =>
            wall.status === 'valid' ? Math.max(top, wall.topMeters) : top, 0);
    }
}
