import type { FeatureCollection, Geometry } from 'geojson';

/** A validated feature identity within an Autark session. */
export type AutkId = number & { readonly __autkId: 'session' };

/** Checks the numeric representation only. Membership and uniqueness belong to the collection. */
export function isAutkId(value: unknown): value is AutkId {
    return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

type Collection = FeatureCollection<Geometry | null>;
const allocatorKey = Symbol.for('@urban-toolkit/autk-core/autkId/v1');
const session = globalThis as typeof globalThis & { [allocatorKey]?: { last: number } };
const allocator = session[allocatorKey] ??= { last: -1 };

/** Reserves a contiguous range and returns its first ID. */
export function reserveAutkIds(count: number): AutkId {
    if (!Number.isSafeInteger(count) || count <= 0 || allocator.last > Number.MAX_SAFE_INTEGER - count) {
        throw new RangeError('Cannot reserve the requested Autark feature IDs.');
    }
    const first = allocator.last + 1;
    allocator.last += count;
    return first as AutkId;
}

/** Allocates an identity for a new feature constructed by an application. */
export function allocateFeatureId(): AutkId {
    return reserveAutkIds(1);
}

function inspectIds(collection: Collection, mode: 'assign' | 'optional' | 'required') {
    const missing = [];
    const seen = new Map<number, number>();
    // When every ID is required, the ID lookup already catches repeated features.
    const references = mode === 'required' ? undefined : new Map<object, number>();
    let highest = allocator.last;
    for (const [position, feature] of collection.features.entries()) {
        const previousReference = references?.get(feature);
        if (previousReference !== undefined) {
            throw new TypeError(`Repeated feature reference at positions ${previousReference} and ${position}.`);
        }
        references?.set(feature, position);
        const descriptor = Object.getOwnPropertyDescriptor(feature, 'autkId');
        if (!descriptor) {
            if (mode === 'required') throw new TypeError(`Missing autkId at position ${position}.`);
            if (mode === 'optional') continue;
            if (!Object.isExtensible(feature)) throw new TypeError(`Cannot assign autkId at position ${position}.`);
            missing.push(feature);
            continue;
        }
        const id: unknown = descriptor.value;
        if (!descriptor.enumerable || !isAutkId(id)) {
            throw new TypeError(`Invalid autkId at position ${position}.`);
        }
        const previous = seen.get(id);
        if (previous !== undefined) throw new TypeError(`Duplicate autkId ${id} at positions ${previous} and ${position}.`);
        seen.set(id, position);
        highest = Math.max(highest, id);
    }
    return { highest, missing, seen };
}

/** Validates IDs on partial updates without allocating IDs or advancing the session counter. */
export function validateSuppliedAutkIds(collection: Collection): void {
    inspectIds(collection, 'optional');
}

/** @internal Index an identified snapshot without assigning IDs or advancing the allocator. */
export function identifiedPositions(collection: Collection): ReadonlyMap<number, number> {
    return inspectIds(collection, 'required').seen;
}

/** Enriches source features in place after validating the entire collection. */
export function ensureAutkIds<C extends Collection>(collection: C): IdentifiedCollection<C> {
    const { highest, missing } = inspectIds(collection, 'assign');
    if (highest > Number.MAX_SAFE_INTEGER - missing.length) throw new RangeError('Autark feature IDs exhausted.');
    allocator.last = highest;
    if (!missing.length) return collection as C & IdentifiedCollection<C>;
    const first = reserveAutkIds(missing.length);
    for (const [offset, feature] of missing.entries()) {
        Object.defineProperty(feature, 'autkId', { value: first + offset, enumerable: true, writable: true, configurable: true });
    }
    return collection as C & IdentifiedCollection<C>;
}

/** The original collection with a validated session ID on every feature. */
export type IdentifiedFeature<C extends Collection = Collection> = C['features'][number] & { autkId: AutkId };
export type IdentifiedCollection<C extends Collection = Collection> = Omit<C, 'features'> & {
    features: IdentifiedFeature<C>[];
};

/** Build once for repeated lookups. Rebuild after membership, identity or feature references change. */
export function indexFeatures<C extends Collection>(collection: C): ReadonlyMap<AutkId, IdentifiedFeature<C>> {
    const index = new Map<AutkId, IdentifiedFeature<C>>();
    for (const feature of ensureAutkIds(collection).features) index.set(feature.autkId, feature);
    return index;
}

/** Look up one source feature by session ID. An absent ID returns undefined. */
export function getFeature<C extends Collection>(collection: C, id: AutkId): IdentifiedFeature<C> | undefined {
    return ensureAutkIds(collection).features.find(feature => feature.autkId === id);
}

/** Resolve in request order, preserving repeated IDs and omitting missing features. */
export function getFeatures<C extends Collection>(collection: C, ids: readonly AutkId[]): IdentifiedFeature<C>[] {
    const index = indexFeatures(collection);
    const result: IdentifiedFeature<C>[] = [];
    for (const id of ids) {
        const feature = index.get(id);
        if (feature) result.push(feature);
    }
    return result;
}

/** Snapshot the session IDs without retaining feature objects. */
export function getFeatureIds(collection: Collection): AutkId[] {
    return ensureAutkIds(collection).features.map(feature => feature.autkId);
}
