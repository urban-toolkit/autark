import { custom } from '@urban-toolkit/autk-ui';
import { ensureAutkIds, type AutkId as SessionId } from '@urban-toolkit/autk-core';

// Original mnt_neighs_proj.geojson order, used only to read older numeric links.
const legacyCodes = [
    'MN0101', 'MN0102', 'MN0191', 'MN0201', 'MN0202', 'MN0203', 'MN0301', 'MN0302',
    'MN0303', 'MN0401', 'MN0402', 'MN0501', 'MN0502', 'MN0601', 'MN0602', 'MN0603',
    'MN0604', 'MN0661', 'MN0701', 'MN0702', 'MN0703', 'MN0801', 'MN0802', 'MN0803',
    'MN0901', 'MN0902', 'MN0903', 'MN1001', 'MN1002', 'MN1101', 'MN1102', 'MN1191',
    'MN1201', 'MN1202', 'MN1203', 'MN1291', 'MN1292', 'MN6491',
];

/** Keep IDs in live state and serialize the dataset's stable neighborhood codes. */
export function neighborhoodSelection(collection: import('geojson').FeatureCollection) {
    const byCode = new Map<string, SessionId>();
    const byId = new Map<SessionId, string>();
    for (const feature of ensureAutkIds(collection).features) {
        const code = feature.properties?.nta2020;
        if (typeof code !== 'string' || !/^MN[0-9]{4}$/.test(code) || byCode.has(code)) {
            throw new Error('Expected a unique NTA 2020 code for each neighborhood.');
        }
        byCode.set(code, feature.autkId);
        byId.set(feature.autkId, code);
    }
    const parse = (raw: string | null) => {
        if (raw === null) return null;
        const ids = new Set<SessionId>();
        for (const token of raw === '' ? [] : raw.split(',')) {
            const code = /^[0-9]+$/.test(token) ? legacyCodes[Number(token)] : token;
            const id = byCode.get(code);
            if (id === undefined) return null;
            ids.add(id);
        }
        return Object.freeze([...ids]);
    };
    const format = (ids: readonly SessionId[]) => ids.map(id => {
        const code = byId.get(id);
        if (code === undefined) throw new Error('Unknown neighborhood ID.');
        return code;
    }).join(',');
    // A cleared brush and an active brush with zero matches are distinct.
    const brushed = custom<readonly SessionId[] | null>(parse, ids => ids === null ? null : format(ids));
    const selected = custom<readonly SessionId[]>(raw => parse(raw) ?? [], ids => ids.length ? format(ids) : null);
    return { brushed, selected };
}

/** Replay a saved rectangle at the receiving plot's size. Two values represent an X-only brush. */
export function savedBrushExtent(box: readonly number[]) {
    const normalized: { x: [number, number]; y?: [number, number] } =
        box.length === 2 ? { x: [box[0], box[1]] } : { x: [box[0], box[2]], y: [box[1], box[3]] };
    return { pixels: {}, normalized };
}
