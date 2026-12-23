import { isMatrix } from '../workspace/runtime/handles';

/** JSON values shared by configuration and learned state. */
export type PortableValue =
    null | boolean | string | number | readonly PortableValue[] | { readonly [key: string]: PortableValue };
export type AlgorithmParameters = Readonly<Record<string, PortableValue>>;
export type ModelFormat = 'numeric' | 'structured';
export type ModelData<F extends ModelFormat = 'numeric'> = F extends 'numeric'
    ? Record<string, number[]>
    : Record<string, PortableValue>;
export type ModelMatrix = { type: 'matrix'; rows: number; cols: number; kind?: 'f32' | 'u32'; data: readonly number[] };
export type ModelTensor = { type: 'tensor'; shape: readonly number[]; kind?: 'f32' | 'u32'; data: readonly number[] };

function record(value: unknown): value is Record<string, unknown> {
    return !!value && typeof value === 'object' && [Object.prototype, null].includes(Object.getPrototypeOf(value));
}

function checkArray(value: Record<string, unknown>) {
    const shape = value.type === 'matrix' ? [value.rows, value.cols] : value.shape;
    const { kind = 'f32', data } = value;
    if (
        !Array.isArray(shape) ||
        !shape.length ||
        !Array.isArray(data) ||
        (kind !== 'f32' && kind !== 'u32') ||
        !shape.every((n) => Number.isSafeInteger(n) && n > 0) ||
        shape.reduce((a, b) => a * b, 1) !== data.length ||
        !data.every(
            (n) =>
                typeof n === 'number' &&
                (kind === 'f32' ? Number.isFinite(Math.fround(n)) : Number.isInteger(n) && n >= 0 && n <= 0xffffffff),
        )
    )
        throw new Error('Invalid model matrix or tensor dimensions, kind or values.');
}

/** Check before cloning so JSON cannot silently discard a field, replace a value, or erase a type. */
function snapshot<T extends AlgorithmParameters>(value: T, label: string, structured = false): T {
    const active = new Set<object>();
    function invalid(): never {
        throw new Error('Invalid ' + label + '. Expected finite, JSON-compatible values.');
    }
    function visit(v: unknown): void {
        if (v === null || typeof v === 'string' || typeof v === 'boolean' || Number.isFinite(v)) return;
        if (!v || typeof v !== 'object' || active.has(v) || isMatrix(v)) invalid();
        active.add(v);
        if (Array.isArray(v)) {
            if (Reflect.ownKeys(v).length !== v.length + 1) invalid();
            for (let i = 0; i < v.length; i++) {
                const d = Object.getOwnPropertyDescriptor(v, i);
                if (!d || !('value' in d)) invalid();
                visit(d.value);
            }
        } else {
            if (!record(v)) invalid();
            for (const key of Reflect.ownKeys(v)) {
                const d = Object.getOwnPropertyDescriptor(v, key)!;
                if (typeof key !== 'string' || !d.enumerable || !('value' in d) || key === '__proto__') invalid();
                visit(d.value);
            }
            if (structured && (v.type === 'matrix' || v.type === 'tensor')) checkArray(v);
        }
        active.delete(v);
    }
    if (!record(value)) invalid();
    visit(value);
    const copy = structuredClone(value);
    function freeze(v: unknown) {
        if (v && typeof v === 'object' && !Object.isFrozen(v)) {
            Object.freeze(v);
            Object.values(v).forEach(freeze);
        }
    }
    freeze(copy);
    return copy;
}

export function parameterSnapshot(parameters: AlgorithmParameters) {
    return snapshot(parameters, 'algorithm parameters');
}

export function modelSnapshot(data: ModelData<ModelFormat>, format: ModelFormat = 'numeric') {
    const copy = snapshot(data, 'model data', format === 'structured');
    if (
        format === 'numeric' &&
        !Object.values(copy).every(
            (v) => Array.isArray(v) && v.every((n) => typeof n === 'number' && Number.isFinite(Math.fround(n))),
        )
    )
        throw new Error('Invalid numeric model data.');
    return copy;
}
