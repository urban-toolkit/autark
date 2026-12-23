import type { FeatureCollection, Geometry } from 'geojson';
import { identifiedPositions, isAutkId, type AutkId, type IdentifiedCollection } from './feature-identity';

type Value = null | boolean | number | string | readonly Value[] | { readonly [key: string]: Value };
type Path = readonly [string, ...string[]];

/** A path addresses literal keys under feature.properties. Arrays are atomic values. */
export type PropertyEdit =
    | { readonly op: 'set'; readonly id: AutkId; readonly path: Path; readonly value: Value }
    | { readonly op: 'unset'; readonly id: AutkId; readonly path: Path };

/** Structural changes only. The application decides which dependent results are stale. */
export interface ChangeSummary {
    readonly affectedIds: readonly AutkId[];
    readonly changedProperties: readonly Path[];
    readonly geometryChanged: boolean;
    readonly membershipChanged: boolean;
}

type RecordValue = Record<string, unknown>;
type Leaf = { path: Path; value: Value | undefined; order: number };
type Branch = Map<string, Branch | Leaf>;
const unsafeKeys = new Set(['__proto__', 'constructor', 'prototype']);

function record(value: unknown): value is RecordValue {
    if (value === null || typeof value !== 'object') return false;
    const prototype = Object.getPrototypeOf(value);
    return prototype === Object.prototype || prototype === null;
}

function ownValue(object: object, key: string): unknown {
    const descriptor = Object.getOwnPropertyDescriptor(object, key);
    if (!descriptor || !descriptor.enumerable || !('value' in descriptor)) {
        throw new TypeError(`Expected an own data property at "${key}".`);
    }
    return descriptor.value;
}

// Snapshot only the incoming JSON payload. Never retain an application's mutable draft.
function copyValue(value: unknown, depth = 0): Value {
    if (value === null || typeof value === 'string' || typeof value === 'boolean') return value;
    if (typeof value === 'number' && Number.isFinite(value)) return value;
    if (depth >= 64) throw new TypeError('Property value is cyclic or exceeds 64 levels.');
    if (Array.isArray(value)) {
        if (Reflect.ownKeys(value).length !== value.length + 1) throw new TypeError('Expected a dense JSON array.');
        const copy: Value[] = [];
        for (let i = 0; i < value.length; i++) copy.push(copyValue(ownValue(value, String(i)), depth + 1));
        return copy;
    }
    if (!record(value)) throw new TypeError('Expected a finite JSON property value.');
    return Object.fromEntries(Reflect.ownKeys(value).map(key => {
        if (typeof key !== 'string') throw new TypeError('Expected a JSON object with string keys.');
        return [key, copyValue(ownValue(value, key), depth + 1)];
    }));
}

function sameValue(before: unknown, after: Value): boolean {
    if (before === after) return true;
    if (Array.isArray(after)) {
        return Array.isArray(before) && before.length === after.length
            && after.every((item, i) => sameValue(before[i], item));
    }
    if (!record(after) || !record(before)) return false;
    const keys = Object.keys(after);
    return keys.length === Object.keys(before).length && keys.every(key =>
        Object.prototype.hasOwnProperty.call(before, key) && sameValue(ownValue(before, key), after[key]));
}

// A leaf cannot also be a parent. Building one tree per target checks both
// conflict orders and lets sibling edits share a single copy of their parent.
function stage(branch: Branch, edit: RecordValue, order: number): void {
    const path = ownValue(edit, 'path');
    if (!Array.isArray(path) || !path.length || path.length > 64) throw new TypeError('Expected 1–64 property keys.');
    const keys: string[] = [];
    for (let i = 0; i < path.length; i++) {
        const key = ownValue(path, String(i));
        if (typeof key !== 'string' || !key || unsafeKeys.has(key)) throw new TypeError('Invalid property path.');
        keys.push(key);
        const previous = branch.get(key);
        if (i === path.length - 1) {
            if (previous) throw new TypeError('Duplicate or overlapping property edits.');
            const value = edit.op === 'set' ? copyValue(ownValue(edit, 'value')) : undefined;
            branch.set(key, { path: keys as [string, ...string[]], value, order });
        } else {
            if (previous && !(previous instanceof Map)) throw new TypeError('Overlapping property edits.');
            const child = previous ?? new Map<string, Branch | Leaf>();
            if (!previous) branch.set(key, child);
            branch = child;
        }
    }
}

function update(base: RecordValue | null, branch: Branch, changed: Path[]): RecordValue | null {
    let result: RecordValue | undefined;
    for (const [key, edit] of branch) {
        const present = base !== null && Object.prototype.hasOwnProperty.call(base, key);
        const before = present ? ownValue(base, key) : undefined;
        let after: unknown;
        if (edit instanceof Map) {
            if (present && !record(before)) throw new TypeError(`Cannot traverse non-object property "${key}".`);
            const parent = present ? before as RecordValue : null;
            after = update(parent, edit, changed);
            if (after === parent) continue;
        } else {
            after = edit.value;
            if (edit.value === undefined ? !present : sameValue(before, edit.value)) continue;
            changed[edit.order] = edit.path;
        }
        result ??= { ...base };
        if (after === undefined) delete result[key];
        else result[key] = after;
    }
    return result ?? base;
}

/**
 * Apply a batch of property edits to an already identified vector collection.
 * Reject invalid IDs, overlapping paths and invalid JSON without changing the source.
 * Missing object parents are created for sets only. An existing null or array is a leaf.
 * Unchanged features, geometry and untouched branches are shared with the source.
 * Treat both snapshots as immutable. A no-op returns the original collection.
 */
export function applyCollectionChanges<G extends Geometry | null>(
    base: FeatureCollection<G>,
    edits: readonly PropertyEdit[],
): { collection: IdentifiedCollection<FeatureCollection<G>>; summary: ChangeSummary } {
    if (Reflect.get(base, '__autk_layer') === 'raster') throw new TypeError('Property edits require a vector collection.');
    if (!Array.isArray(edits)) throw new TypeError('Expected a property edit array.');
    const positions = identifiedPositions(base);
    const plans = new Map<AutkId, Branch>();
    for (const [order, edit] of edits.entries()) {
        if (!record(edit)) throw new TypeError('Expected a property edit.');
        const op = ownValue(edit, 'op');
        if (op !== 'set' && op !== 'unset') throw new TypeError('Unknown property operation.');
        if (Reflect.ownKeys(edit).length !== (op === 'set' ? 4 : 3)) throw new TypeError('Unexpected property edit fields.');
        const id = ownValue(edit, 'id');
        if (!isAutkId(id) || !positions.has(id)) throw new TypeError('Unknown property edit target.');
        const plan = plans.get(id) ?? new Map<string, Branch | Leaf>();
        stage(plan, edit, order);
        plans.set(id, plan);
    }

    const affectedIds: AutkId[] = [];
    const changed: Path[] = [];
    let collection = base;
    for (const [id, plan] of plans) {
        const index = positions.get(id)!;
        const feature = base.features[index];
        const original = feature.properties;
        if (original !== null && !record(original)) throw new TypeError('Expected a properties object or null.');
        const properties = update(original, plan, changed);
        if (original === properties) continue;
        if (collection === base) collection = { ...base, features: base.features.slice() };
        collection.features[index] = { ...feature, properties };
        affectedIds.push(id);
    }
    // Tree traversal groups siblings. Report distinct paths in the original edit order.
    const paths = new Map<string, Path>();
    changed.forEach(path => paths.set(JSON.stringify(path), path));
    const summary = { affectedIds, changedProperties: [...paths.values()], geometryChanged: false, membershipChanged: false };
    // identifiedPositions validated every source ID. Property edits preserve them.
    return { collection: collection as IdentifiedCollection<FeatureCollection<G>>, summary };
}
