/**
 * @module LayerUtils
 * Shared helpers for the toolkit's layer taxonomy.
 *
 * This module centralizes the canonical `LayerType` guard and the GeoJSON
 * geometry classification used by layer-loading code. It keeps layer identity
 * checks and geometry-to-layer inference consistent across packages that share
 * the same taxonomy.
 */
import type { Feature, FeatureCollection, Geometry } from 'geojson';

import type { LayerType } from './types-layer';

/**
 * Type guard checking whether a string is a supported shared layer type.
 *
 * @param value Candidate layer identifier to validate.
 * @returns `true` when `value` is a recognized `LayerType`, narrowing the type.
 * @throws Never throws.
 * @example
 * if (isLayerType(userInput)) {
 *   // userInput is now typed as LayerType
 * }
 */
export function isLayerType(value: string): value is LayerType {
    return value === 'surface'
        || value === 'water'
        || value === 'parks'
        || value === 'roads'
        || value === 'buildings'
        || value === 'points'
        || value === 'polygons'
        || value === 'polylines'
        || value === 'raster'
        || value === 'tiles';
}

/**
 * Maps a GeoJSON geometry type to the corresponding shared layer family.
 *
 * @param geometryType GeoJSON geometry type to classify.
 * @returns One of `points`, `polylines`, or `polygons`.
 * @throws Never throws.
 * @example
 * mapGeometryTypeToLayerType('Polygon');  // 'polygons'
 * mapGeometryTypeToLayerType('Point');    // 'points'
 */
export function mapGeometryTypeToLayerType(
    geometryType: Geometry['type'],
): Extract<LayerType, 'points' | 'polygons' | 'polylines'> {
    switch (geometryType) {
        case 'Point':
        case 'MultiPoint':
            return 'points';
        case 'LineString':
        case 'MultiLineString':
            return 'polylines';
        case 'Polygon':
        case 'MultiPolygon':
        case 'GeometryCollection':
            return 'polygons';
    }
}

/** Full width in workspace units. CPU buffering uses half on each side. */
export const DEFAULT_LINE_WIDTH = 12;

/** Traverse in source order without splitting multipart geometries or renumbering features. */
export function* geometryLeaves(geometry: Geometry | null): Generator<Exclude<Geometry, { type: 'GeometryCollection' }>> {
    if (!geometry) return;
    if (geometry.type === 'GeometryCollection') {
        for (const child of geometry.geometries) yield* geometryLeaves(child);
    } else {
        yield geometry;
    }
}

/** Classify all leaves. Mixed collections require a caller-selected render role. */
export function inferGeometryFamily(collection: FeatureCollection<Geometry | null>) {
    const families = new Set<ReturnType<typeof mapGeometryTypeToLayerType>>();
    for (const [index, feature] of collection.features.entries()) {
        validateGeometry(feature.geometry, index);
        for (const leaf of geometryLeaves(feature.geometry)) families.add(mapGeometryTypeToLayerType(leaf.type));
    }
    if (families.size > 1) return 'mixed' as const;
    return families.values().next().value;
}

/**
 * Infers a layer type from a homogeneous collection of vector geometries.
 *
 * Throws when the collection is empty, contains only null geometries,
 * or mixes multiple geometry families that require an explicit layer type.
 *
 * @param collection Source feature collection to inspect.
 * @param layerId Layer identifier used in diagnostics.
 * @returns Inferred layer family.
 * @throws If the collection is empty, geometry-less, or mixes multiple geometry families.
 */
export function inferCollectionLayerType(collection: FeatureCollection<Geometry | null>, layerId: string): ReturnType<typeof mapGeometryTypeToLayerType> {
    const family = inferGeometryFamily(collection);
    if (family === 'mixed') {
        throw new Error(`Layer "${layerId}": cannot infer layer type from mixed geometry families. Pass an explicit type or split the collection.`);
    }
    if (family) {
        return family;
    }

    throw new Error(`Layer "${layerId}": cannot infer layer type from an empty or geometry-less collection.`);
}

/** The geometry family each vector role consumes. Polygon builders also accept ring paths. */
const vectorRoles = {
    points: 'points', roads: 'polylines', polylines: 'polylines',
    buildings: 'polygons', parks: 'polygons', water: 'polygons', surface: 'polygons', polygons: 'polygons',
} as const;

export type VectorLayerType = keyof typeof vectorRoles;

/** Validate a vector role at runtime, including callers using untyped input. */
export function assertVectorLayerType(value: unknown, id: string): asserts value is VectorLayerType {
    if (typeof value !== 'string' || !Object.prototype.hasOwnProperty.call(vectorRoles, value)) {
        throw new Error(`Layer "${id}": unknown layer type for vector data: "${String(value)}".`);
    }
}

/** Check GeoJSON discriminants recursively without rejecting a null feature geometry. */
export function validateGeometry(geometry: Geometry | null, index: number, child = false): void {
    if (geometry === null && !child) return;
    if (geometry?.type === 'GeometryCollection' && Array.isArray(geometry.geometries)) {
        for (const part of geometry.geometries) validateGeometry(part, index, true);
    } else if (!geometry || geometry.type === 'GeometryCollection' ||
        !mapGeometryTypeToLayerType(geometry.type) || !Array.isArray(geometry.coordinates)) {
        throw new Error(`Invalid GeoJSON geometry at feature ${index} (type "${geometry?.type}").`);
    }
}

/** Resolve a vector role independently of the capabilities of the consuming renderer. */
export function resolveRenderLayerType(collection: FeatureCollection<Geometry | null>, id: string,
    renderer: 'map' | 'compute', explicit?: LayerType | null): VectorLayerType {
    const type = explicit ?? inferCollectionLayerType(collection, id);
    if (renderer === 'compute' && (type === 'points' || type === 'tiles' || type === 'raster' || type === 'background')) {
        throw new Error(`ComputeRender: layer "${id}" has unsupported layer type "${type}". Use line or polygon layers.`);
    }
    assertVectorLayerType(type, id);
    if (explicit != null) collection.features.forEach((feature, index) => validateGeometry(feature.geometry, index));
    return type;
}

export function acceptsGeometry(role: VectorLayerType, geometry: Geometry): boolean {
    if (geometry.type === 'GeometryCollection') return true;
    const family = mapGeometryTypeToLayerType(geometry.type);
    return family === vectorRoles[role] || (vectorRoles[role] === 'polygons' && family === 'polylines');
}

/** Count skipped rows or parts without retaining all source indices. */
export class GeometryDiagnostics {
    private readonly skips = new Map<string, { count: number; first: number }>();

    constructor(private readonly layer: string) {}

    accepts(feature: Feature<Geometry | null>, index: number, role: VectorLayerType): feature is Feature {
        if (feature.geometry && acceptsGeometry(role, feature.geometry)) return true;
        this.skip(index, feature.geometry?.type ?? 'null geometry');
        return false;
    }

    *leaves(geometry: Geometry | null, index: number, role: VectorLayerType) {
        if (!geometry) this.skip(index, 'null geometry');
        for (const leaf of geometryLeaves(geometry)) {
            if (acceptsGeometry(role, leaf)) yield leaf;
            else this.skip(index, leaf.type);
        }
    }

    skip(index: number, reason: string): void {
        const entry = this.skips.get(reason);
        if (entry) entry.count++;
        else this.skips.set(reason, { count: 1, first: index });
    }

    report(): void {
        if (!this.skips.size) return;
        const summary = Array.from(this.skips, ([reason, { count, first }]) =>
            `${count} skipped (first at feature ${first}): ${reason}`);
        console.warn(`Layer "${this.layer}": ${summary.join(', ')}.`);
    }
}
