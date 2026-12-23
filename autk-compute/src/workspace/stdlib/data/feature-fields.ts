import type { Feature, FeatureCollection, Geometry } from 'geojson';
import { align, bindLayout, bindOrder, layoutOf, orderOf, permutation, type FeatureOrder } from './feature-order';
import { ensureAutkIds, type IdentifiedCollection, valueAtPath } from '@urban-toolkit/autk-core';
import type { GpuMatrix, GpuWorkspace, MatrixData } from '../../workspace';
import { packGeometry, unpackGeometry } from './geometry-encoding';

import type { FieldSpec, FieldSchema, GpuField, GpuFields, FieldValue, HostFields } from './types';
export type {
    FieldSpec,
    FieldSchema,
    GpuField,
    GpuFields,
    FieldValue,
    HostFields,
    HostMatrix,
    FieldProgram,
    GpuFieldProgram,
    GpuFieldResult,
} from './types';

type NumericSpec = Exclude<FieldSpec, { type: 'geometry' }>;
type PackedField =
    | { spec: NumericSpec; data: Float32Array; offsets?: Uint32Array; width: number }
    | { spec: { type: 'geometry' }; points: Float32Array; topology: Uint32Array };
type PackedFields = Record<string, PackedField>;
type Row = Feature<Geometry | null>;

export function validateNames(names: readonly string[]) {
    if (
        !Array.isArray(names) ||
        !names.length ||
        new Set(names).size !== names.length ||
        Array.from(names).some((n) => typeof n !== 'string' || !n.trim() || n === '__proto__')
    )
        throw new Error('Expected distinct, nonempty field names.');
}

export function validateBindings(schema: FieldSchema, bindings: Record<string, unknown>) {
    const names = Object.keys(schema);
    if (
        !bindings ||
        Object.keys(bindings).length !== names.length ||
        names.some((name) => !Object.prototype.hasOwnProperty.call(bindings, name))
    )
        throw new Error('Expected exactly the named inputs: ' + names.join(', '));
}

function dimensions(shape: readonly number[]) {
    if (!Array.isArray(shape)) throw new Error('Expected a numeric shape.');
    let width = 1;
    for (const n of shape) {
        if (!Number.isSafeInteger(n) || n < 1 || (width *= n) > 0xffffffff)
            throw new Error('Expected positive dimensions within GPU limits.');
    }
    return width;
}

// A dense field has one row per observation. A variable-length field has one row
// per item, with u32 offsets measured in items, never bytes.
function layout(spec: NumericSpec) {
    let shape: readonly number[];
    let variable = false;
    switch (spec.type) {
        case 'scalar':
            shape = [];
            break;
        case 'vector':
            shape = [spec.length];
            break;
        case 'matrix':
            variable = spec.rows === 'auto';
            shape = spec.rows === 'auto' ? [spec.cols] : [spec.rows, spec.cols];
            break;
        case 'image':
            shape = spec.channels === undefined ? [spec.height, spec.width] : [spec.height, spec.width, spec.channels];
            break;
        case 'tensor':
            if (!spec.shape?.length) throw new Error('Expected a tensor shape.');
            shape = spec.shape;
            break;
        case 'sequence':
            variable = true;
            shape = spec.shape ?? [];
            break;
        case 'timeseries': {
            if (spec.irregular !== undefined && typeof spec.irregular !== 'boolean')
                throw new Error('Expected a boolean irregular flag.');
            const channels = spec.channels === undefined ? 1 : dimensions([spec.channels]);
            const sample = spec.irregular ? [channels + 1] : spec.channels === undefined ? [] : [channels];
            variable = spec.length === undefined || spec.length === 'auto';
            shape = typeof spec.length === 'number' ? [spec.length, ...sample] : sample;
            if (!variable && typeof spec.length !== 'number') throw new Error('Invalid time series length.');
            break;
        }
        default:
            throw new Error('Unknown field type.');
    }
    return { shape, variable, width: dimensions(shape) };
}

export function freezeSchema<S extends FieldSchema>(schema: S): S {
    if (!schema || typeof schema !== 'object' || Array.isArray(schema)) throw new Error('Expected a field schema.');
    validateNames(Object.keys(schema));
    const entries = Object.entries(schema).map(([name, spec]) => {
        if (!spec || typeof spec !== 'object') throw new Error('Invalid field ' + name);
        if (spec.type !== 'geometry') layout(spec);
        const shape = 'shape' in spec && spec.shape ? { shape: Object.freeze([...spec.shape]) } : {};
        return [name, Object.freeze({ ...spec, ...shape })];
    });
    return Object.freeze(Object.fromEntries(entries)) as S;
}

function arrayLike(value: unknown): value is ArrayLike<unknown> {
    return Array.isArray(value) || (ArrayBuffer.isView(value) && !(value instanceof DataView));
}

/** Shared row-major packing for strict algorithm inputs and the padded legacy WGSL API. */
export function writeNumeric(
    out: Float32Array,
    offset: number,
    value: unknown,
    shape: readonly number[],
    field?: string,
) {
    function write(v: unknown, depth: number) {
        if (depth === shape.length) {
            if (field && (typeof v !== 'number' || !Number.isFinite(Math.fround(v))))
                throw new Error('Expected finite numeric ' + field);
            const n = Number(v);
            out[offset++] = Number.isFinite(n) ? n : 0;
            return;
        }
        const items = arrayLike(v) ? v : [];
        if (field && items.length !== shape[depth]) throw new Error('Unexpected shape for ' + field);
        for (let i = 0; i < shape[depth]; i++) write(items[i], depth + 1);
    }
    // Packed pixel data can be supplied directly without constructing nested arrays.
    if (field && shape.length > 1 && ArrayBuffer.isView(value) && arrayLike(value)) {
        if (value.length !== dimensions(shape)) throw new Error('Unexpected shape for ' + field);
        for (let i = 0; i < value.length; i++) write(value[i], shape.length);
    } else write(value, 0);
}

function validateTimes(
    spec: NumericSpec,
    data: MatrixData,
    offsets: Uint32Array | undefined,
    i: number,
    width: number,
    field: string,
) {
    if (spec.type !== 'timeseries' || !spec.irregular) return;
    const step = (spec.channels ?? 1) + 1;
    const start = offsets ? offsets[i] * width : i * width;
    const end = offsets ? offsets[i + 1] * width : start + width;
    for (let j = start + step; j < end; j += step)
        if (!(data[j] > data[j - step])) throw new Error('Expected increasing f32 times for ' + field);
}

export function packFields(features: readonly Row[], schema: FieldSchema, paths: readonly string[]): PackedFields {
    if (!features.length) throw new Error('Expected at least one feature.');
    return Object.fromEntries(
        Object.entries(schema).map(([name, spec], index) => {
            const path = paths[index];
            const key = path.startsWith('properties.') ? path : 'properties.' + path;
            if (spec.type === 'geometry') {
                const source =
                    path === 'geometry'
                        ? features
                        : features.map((f) => ({
                              ...f,
                              geometry: valueAtPath(f, key) as Geometry | null,
                          }));
                return [name, { spec, ...packGeometry(source, true) }];
            }
            const { shape, variable, width } = layout(spec);
            const offsets = variable ? new Uint32Array(features.length + 1) : undefined;
            const values = features.map((feature, i) => {
                const v = valueAtPath(feature, key);
                if (offsets) {
                    if (!arrayLike(v)) throw new Error('Expected a sequence for ' + path + ' at feature ' + i);
                    const end = offsets[i] + v.length;
                    if (end > 0xffffffff) throw new Error('Sequence exceeds GPU limits.');
                    offsets[i + 1] = end;
                }
                return v;
            });
            const rows = offsets ? offsets[features.length] : features.length;
            const data = new Float32Array(dimensions([Math.max(1, rows), width]));
            values.forEach((value, i) => {
                const field = path + ' at feature ' + i;
                if (offsets && arrayLike(value)) {
                    for (let j = 0; j < value.length; j++)
                        writeNumeric(data, (offsets[i] + j) * width, value[j], shape, field);
                } else writeNumeric(data, i * width, value, shape, field);
                validateTimes(spec, data, offsets, i, width, field);
            });
            return [name, { spec, data, offsets, width }];
        }),
    );
}

// Retain only the immutable packing metadata. Payloads, including values produced
// by later GPU operations, stay on the device during realignment.
const layouts = new WeakMap<GpuMatrix, { ids: FeatureOrder; index: Uint32Array; geometry: boolean }>();

function idsOf(field: GpuField) {
    const index = field.type === 'geometry' ? field.topology : field.offsets;
    const data = field.type === 'geometry' ? field.points : field.data;
    const layout = index && layouts.get(index);
    if (
        layoutOf(data) !== (layout && index) ||
        (layout && layout.geometry !== (field.type === 'geometry')) ||
        (index && orderOf(data))
    ) throw new Error('Incompatible feature field layout.');
    return index ? layout?.ids : orderOf(data);
}

export function fieldOrder(fields: GpuFields) {
    const entries = Object.values(fields);
    if (!entries.length) throw new Error('Expected at least one GPU field.');
    const ids = idsOf(entries[0]);
    for (const field of entries) {
        if (!!ids !== !!idsOf(field)) throw new Error('Cannot combine numerical fields and identified feature fields.');
    }
    return ids;
}

// Rebase preorder node and point ranges for each moved subtree. Empty sequences
// and empty geometries produce no item indices, even when all features are empty.
function rearrange(index: Uint32Array, geometry: boolean, order: Uint32Array, rows: number) {
    const next = new Uint32Array(index.length);
    const items = new Uint32Array(rows);
    const base = 1 + order.length;
    let cursor = 0;
    let node = 0;
    if (geometry) next[0] = order.length;
    order.forEach((source, target) => {
        const root = index[source + 1];
        const offset = base + root * 4;
        const start = geometry ? index[offset + 1] : index[source];
        const end = geometry ? index[offset + 2] : index[source + 1];
        if (geometry) {
            next[target + 1] = node;
            const delta = node - root;
            for (let n = root; n < index[offset + 3]; n++) {
                const from = base + n * 4;
                const to = base + node++ * 4;
                next[to] = index[from];
                next[to + 1] = index[from + 1] - start + cursor;
                next[to + 2] = index[from + 2] - start + cursor;
                next[to + 3] = index[from + 3] + delta;
            }
        } else {
            next[target + 1] = cursor + end - start;
        }
        for (let item = start; item < end; item++) items[cursor++] = item;
    });
    return { next, items };
}

export async function alignFields(gpu: GpuWorkspace, fields: GpuFields, expectedIds?: FeatureOrder) {
    const ids = fieldOrder(fields);
    if (!ids) {
        if (expectedIds) throw new Error('Expected identified feature outputs.');
        return fields;
    }
    const target = expectedIds ?? ids;
    const result: Record<string, GpuField> = {};
    for (const [name, field] of Object.entries(fields)) {
        if (field.type !== 'geometry' && !field.offsets) {
            result[name] = { ...field, data: await align(gpu, field.data, target) };
            continue;
        }
        const layout = layouts.get(field.type === 'geometry' ? field.topology : field.offsets!)!;
        const order = permutation(layout.ids, target);
        if (!order) {
            result[name] = field;
            continue;
        }
        const values = field.type === 'geometry' ? field.points : field.data;
        const { next, items } = rearrange(layout.index, layout.geometry, order, values.rows);
        const index = await gpu.upload(next);
        const data = bindLayout(await gpu.gather(values, await gpu.upload(items)), index);
        layouts.set(index, { ids: target, index: next, geometry: layout.geometry });
        result[name] = field.type === 'geometry'
            ? { ...field, points: data, topology: index }
            : { ...field, data, offsets: index };
    }
    return result;
}

export async function uploadPacked(gpu: GpuWorkspace, { packed, ids }: { packed: PackedFields; ids: FeatureOrder }): Promise<GpuFields> {
    const fields: Record<string, GpuField> = {};
    for (const [name, field] of Object.entries(packed)) {
        if ('points' in field) {
            const topology = await gpu.upload(field.topology);
            layouts.set(topology, { ids, index: field.topology, geometry: true });
            const points = bindLayout(await gpu.upload(field.points, 4), topology);
            fields[name] = { ...field.spec, count: field.topology[0], topology, points };
        } else {
            const data = await gpu.upload(field.data, field.width);
            if (field.offsets) {
                const offsets = await gpu.upload(field.offsets);
                layouts.set(offsets, { ids, index: field.offsets, geometry: false });
                fields[name] = { ...field.spec, data: bindLayout(data, offsets), offsets };
            } else fields[name] = { ...field.spec, data: bindOrder(data, ids) };
        }
    }
    return fields;
}

export function defaultPath(schema: FieldSchema, name: string) {
    return schema[name].type === 'geometry' ? 'geometry' : name;
}

export function prepareFields<S extends FieldSchema>(
    collection: FeatureCollection<Geometry | null>,
    specs: S,
    attributes?: Record<string, string>,
) {
    const schema = freezeSchema(specs);
    const names = Object.keys(schema);
    if (attributes) validateBindings(schema, attributes);
    const paths = names.map((name) => (attributes ? attributes[name] : defaultPath(schema, name)));
    validateNames(paths);
    const { features } = ensureAutkIds(collection);
    return { packed: packFields(features, schema, paths), ids: features.map(feature => feature.autkId) };
}

export function fieldHandles(fields: GpuFields): GpuMatrix[] {
    return Object.values(fields).flatMap((f) =>
        f.type === 'geometry' ? [f.points, f.topology] : f.offsets ? [f.data, f.offsets] : [f.data],
    );
}

export function validateFields(fields: GpuFields, schema?: FieldSchema, count?: number) {
    validateNames(Object.keys(fields));
    if (schema) validateBindings(schema, fields);
    for (const [name, field] of Object.entries(fields)) {
        const spec = schema?.[name] ?? field;
        const fail = () => {
            throw new Error('Incompatible GPU field ' + name);
        };
        if (!field || spec.type !== field.type) fail();
        let rows: number;
        if (field.type === 'geometry') {
            rows = field.count;
            if (
                !Number.isSafeInteger(rows) ||
                rows < 1 ||
                field.points.kind !== 'f32' ||
                field.points.cols !== 4 ||
                field.topology.kind !== 'u32' ||
                field.topology.cols !== 1 ||
                field.topology.rows < 1 + 5 * rows ||
                (field.topology.rows - 1 - rows) % 4 !== 0
            )
                fail();
        } else {
            const { data, offsets } = field;
            const actual = layout(field);
            const expected = layout(spec as NumericSpec);
            if (
                actual.variable !== expected.variable ||
                actual.shape.join() !== expected.shape.join() ||
                (spec.type === 'timeseries' && field.type === 'timeseries' && !!spec.irregular !== !!field.irregular) ||
                data.cols !== expected.width ||
                data.kind !== 'f32' ||
                !!offsets !== expected.variable
            )
                fail();
            if (offsets && (offsets.kind !== 'u32' || offsets.cols !== 1 || offsets.rows < 2)) fail();
            rows = offsets ? offsets.rows - 1 : data.rows;
        }
        if (count !== undefined && rows !== count) fail();
        count = rows;
    }
    return count!;
}

function unpackField(field: Exclude<GpuField, { type: 'geometry' }>, data: MatrixData, offsets?: Uint32Array) {
    const { shape, width } = layout(field);
    if (!data.every(Number.isFinite)) throw new Error('Algorithm produced nonfinite results.');
    let cursor = 0;
    function item(depth: number): FieldValue {
        if (depth === shape.length) return data[cursor++];
        return Array.from({ length: shape[depth] }, () => item(depth + 1));
    }
    if (!offsets)
        return Array.from({ length: field.data.rows }, (_, i) => {
            validateTimes(field, data, offsets, i, width, 'output');
            return item(0);
        });
    const end = offsets[offsets.length - 1];
    if (
        offsets[0] !== 0 ||
        Math.max(1, end) * width !== data.length ||
        offsets.some((n, i) => i > 0 && n < offsets[i - 1])
    )
        throw new Error('Invalid sequence offsets.');
    return Array.from({ length: offsets.length - 1 }, (_, i) => {
        validateTimes(field, data, offsets, i, width, 'output');
        return Array.from({ length: offsets[i + 1] - offsets[i] }, () => item(0));
    });
}

export async function readFields(gpu: GpuWorkspace, fields: GpuFields): Promise<HostFields> {
    validateFields(fields);
    const reads = new Map<GpuMatrix, Promise<MatrixData>>();
    function read(m: GpuMatrix) {
        if (!reads.has(m)) reads.set(m, gpu.read(m));
        return reads.get(m)!;
    }
    return Object.fromEntries(
        await Promise.all(
            Object.entries(fields).map(async ([name, field]) => {
                const values =
                    field.type === 'geometry'
                        ? unpackGeometry(
                              (await read(field.topology)) as Uint32Array,
                              (await read(field.points)) as Float32Array,
                              field.count,
                          )
                        : unpackField(
                              field,
                              await read(field.data),
                              field.offsets ? ((await read(field.offsets)) as Uint32Array) : undefined,
                          );
                return [name, values];
            }),
        ),
    );
}

/** A one-off feature transformation using the same GPU fields as registered algorithms. */
export function attachFields<G extends Geometry | null>(
    collection: IdentifiedCollection<FeatureCollection<G>>,
    outputs?: HostFields,
    columns: readonly string[] = [],
    values?: MatrixData,
): IdentifiedCollection<FeatureCollection<G>> {
    const entries = Object.entries(outputs ?? {});
    if (values && entries.some(([key]) => columns.includes(key))) throw new Error('Duplicate algorithm output name.');
    if (!values && !outputs) return collection;
    const features = collection.features.map((feature, i) => {
        const previous = feature.properties?.compute;
        if (previous !== undefined && (!previous || typeof previous !== 'object' || Array.isArray(previous)))
            throw new Error('Cannot store results under a non-object compute property.');
        const compute = { ...previous };
        for (const [name, column] of entries) compute[name] = column[i];
        if (values) columns.forEach((field, c) => (compute[field] = values[i * columns.length + c]));
        return { ...feature, properties: { ...feature.properties, compute } };
    });
    return { ...collection, features };
}
