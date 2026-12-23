import { ensureAutkIds, valueAtPath, type IdentifiedCollection } from '@urban-toolkit/autk-core';
import { featureRows } from '../../feature-snapshot';
import type { FeatureCollection, Geometry } from 'geojson';
import type { AggregateScope, FeatureSet } from '../types';
import { packGeometry } from '../../workspace/stdlib/data/geometry-encoding';

type Collection = FeatureCollection<Geometry | null>;

export function groupsFor(collection: Collection, scope: AggregateScope) {
    const source = ensureAutkIds(collection);
    const groups = new Map<number | string, number[]>();
    const field = scope.type === 'group' ? scope.groupBy : undefined;
    if (scope.type === 'group' && (!field || ['compute', 'sourceAutkIds', '__proto__'].includes(field)))
        throw new Error('Invalid groupBy property.');
    collection.features.forEach((f, i) => {
        const key = field ? f.properties?.[field] : 0;
        if (typeof key !== 'string' && !Number.isFinite(key))
            throw new Error('Group keys must be strings or finite numbers.');
        let group = groups.get(key);
        if (!group) groups.set(key, (group = []));
        group.push(i);
    });
    const rows = [...groups.values()];
    const output: FeatureCollection<null> = {
        type: 'FeatureCollection',
        features: [...groups].map(([key, indices]) => ({
            type: 'Feature',
            geometry: null,
            properties: { ...(field ? { [field]: key } : {}), sourceAutkIds: indices.map(i => source.features[i].autkId) },
        })),
    };
    return { source, output: ensureAutkIds(output), ...packMembership(rows) };
}

function packMembership(rows: number[][]) {
    const offsets = new Uint32Array(rows.length + 1);
    let total = 0;
    rows.forEach((row, i) => {
        total += row.length;
        if (total > 0xffffffff) throw new Error('GPU membership exceeds u32 capacity.');
        offsets[i + 1] = total;
    });
    const members = new Uint32Array(Math.max(1, total));
    rows.forEach((row, i) => members.set(row, offsets[i]));
    return { offsets, members };
}

export function relatedRows(primary: IdentifiedCollection<Collection>, set: FeatureSet) {
    const sources = primary === set.collection ? primary : ensureAutkIds(set.collection);
    const map = set.members;
    if (!map) return undefined;
    const rows = featureRows(sources.features);
    if (map.size !== primary.features.length) throw new Error('Expected one membership list per primary feature.');
    return packMembership(
        primary.features.map(({ autkId }) => {
            const ids = map.get(autkId);
            if (!ids || new Set(ids).size !== ids.length) throw new Error('Missing or duplicate membership.');
            return ids.map((id) => {
                const index = rows.get(id);
                if (index === undefined) throw new Error('Unknown secondary autkId: ' + id);
                return index;
            });
        }),
    );
}

/** Build member accessors without copying secondary attributes for overlapping sets. */
export function memberBindings(
    set: FeatureSet,
    membership: ReturnType<typeof packMembership> | undefined,
    sizeName: 'setSize' | 'groupSize',
) {
    const buffers: Record<string, Float32Array | Uint32Array> = Object.create(null);
    const declarations: string[] = [];
    const symbols = [sizeName, 'autkStart', 'autkIndex'];
    const bind = (name: string, data: Float32Array | Uint32Array, type: string) => {
        symbols.push(name);
        declarations.push(`@group(0) @binding(BIND${declarations.length}) var<storage,read> ${name}:array<${type}>;`);
        buffers[name] = data;
    };
    const functions = [`var<private> ${sizeName}:u32;`];
    const features = set.collection.features;
    let initialize = `${sizeName}=${features.length}u;`;
    if (membership) {
        bind('autkOffsets', membership.offsets, 'u32');
        bind('autkMembers', membership.members, 'u32');
        functions.push('var<private> autkStart:u32; fn autkIndex(j:u32)->u32{return autkMembers[autkStart+j];}');
        initialize = `autkStart=autkOffsets[idx]; ${sizeName}=autkOffsets[idx+1u]-autkStart;`;
    } else functions.push('fn autkIndex(j:u32)->u32{return j;}');
    for (const [name, path] of Object.entries(set.variableMapping)) {
        symbols.push(name + 'At');
        if (path === 'geometry') {
            const { topology, points } = packGeometry(features);
            bind(name + '_topology', topology, 'u32');
            bind(name + '_points', points, 'vec4f');
            symbols.push(name + '_node');
            functions.push(`fn ${name}_node(j:u32)->AutkGeometryNode{
                let start=1u+${name}_topology[0]+4u*j;
                return AutkGeometryNode(j,${name}_topology[start],${name}_topology[start+1u],${name}_topology[start+2u],${name}_topology[start+3u]);
            }
            fn ${name}At(j:u32)->AutkGeometryNode{return ${name}_node(${name}_topology[autkIndex(j)+1u]);}`);
            continue;
        }
        const key =
            path === 'id' || path.startsWith('properties.') || path.startsWith('geometry.')
                ? path
                : 'properties.' + path;
        const array = set.attributeArrays?.[name];
        const matrix = set.attributeMatrices?.[name];
        const data: number[] = [];
        const offsets = [0];
        for (const f of features) {
            const value = valueAtPath(f, key);
            const push = (v: unknown) => data.push(Number.isFinite(Number(v)) ? Number(v) : 0);
            if (matrix) {
                const rows = matrix.rows === 'auto' ? (Array.isArray(value) ? value.length : 0) : matrix.rows;
                for (let r = 0; r < rows; r++)
                    for (let c = 0; c < matrix.cols; c++) push(Array.isArray(value) ? value[r]?.[c] : 0);
            } else if (array !== undefined) {
                for (let i = 0; i < array; i++) push(Array.isArray(value) ? value[i] : 0);
            } else push(value);
            offsets.push(data.length);
        }
        bind(name + 'Values', Float32Array.from(data.length ? data : [0]), 'f32');
        if (matrix || array !== undefined) {
            bind(name + 'Offsets', Uint32Array.from(offsets), 'u32');
            symbols.push(name + 'Length');
            functions.push(`fn ${name}At(j:u32,k:u32)->f32{return ${name}Values[${name}Offsets[autkIndex(j)]+k];}
                fn ${name}Length(j:u32)->u32{let r=autkIndex(j);return ${name}Offsets[r+1u]-${name}Offsets[r];}`);
        } else functions.push(`fn ${name}At(j:u32)->f32{return ${name}Values[autkIndex(j)];}`);
    }
    return {
        buffers,
        symbols,
        geometry: Object.values(set.variableMapping).includes('geometry'),
        declare: (first: number) =>
            declarations
                .map((s, i) => s.replace('BIND' + i, String(first + i)))
                .concat(functions)
                .join('\n'),
        initialize:
            initialize +
            Object.keys(buffers)
                .map((n) => `_ = ${n}[0];`)
                .join('\n'),
    };
}
