import type { FeatureCollection, Geometry } from 'geojson';

/** A validated feature identity within an Autark session. */
export type AutkId = number & { readonly __autkId: 'session' };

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
        if (!descriptor.enumerable || typeof id !== 'number' || !Number.isSafeInteger(id) || id < 0) {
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
export function ensureAutkIds(collection: Collection): void {
    const { highest, missing } = inspectIds(collection, 'assign');
    if (highest > Number.MAX_SAFE_INTEGER - missing.length) throw new RangeError('Autark feature IDs exhausted.');
    allocator.last = highest;
    if (!missing.length) return;
    const first = reserveAutkIds(missing.length);
    for (const [offset, feature] of missing.entries()) {
        Object.defineProperty(feature, 'autkId', { value: first + offset, enumerable: true, writable: true, configurable: true });
    }
}

/** Resolves IDs against a snapshot of source positions without retaining source features. */
export class FeatureIndex {
    private readonly length: number;
    private readonly first: AutkId;
    private readonly ids?: readonly AutkId[];
    private readonly positions?: ReadonlyMap<AutkId, number>;

    constructor(collection: Collection) {
        ensureAutkIds(collection);
        const ids = collection.features.map(feature => (feature as typeof feature & { autkId: AutkId }).autkId);
        this.length = ids.length;
        this.first = ids[0] ?? (0 as AutkId);
        if (!ids.every((id, position) => id === this.first + position)) {
            this.ids = ids;
            this.positions = new Map(ids.map((id, position) => [id, position]));
        }
    }

    idAt(position: number): AutkId | undefined {
        if (!Number.isInteger(position) || position < 0 || position >= this.length) return undefined;
        return this.ids ? this.ids[position] : (this.first + position) as AutkId;
    }

    indexOf(autkId: AutkId): number | undefined {
        if (!Number.isSafeInteger(autkId)) return undefined;
        if (this.positions) return this.positions.get(autkId);
        const position = autkId - this.first;
        return Number.isInteger(position) && position >= 0 && position < this.length ? position : undefined;
    }

    idsAt(positions: readonly number[]): AutkId[] {
        const result: AutkId[] = [];
        for (const position of positions) {
            const id = this.idAt(position);
            if (id !== undefined) result.push(id);
        }
        return result;
    }

    positionsOf(autkIds: readonly AutkId[]): number[] {
        const result: number[] = [];
        for (const id of autkIds) {
            const position = this.indexOf(id);
            if (position !== undefined) result.push(position);
        }
        return result;
    }
}
