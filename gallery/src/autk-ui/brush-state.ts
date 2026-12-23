import type { Codec } from '@urban-toolkit/autk-ui';
import { neighborhoodSelection as byCode } from './neighborhood-selection';
export { savedBrushExtent } from './neighborhood-selection';

// Original mnt_neighs_proj.geojson order, used only to read older numeric links.
const legacyCodes = [
    'MN0101', 'MN0102', 'MN0191', 'MN0201', 'MN0202', 'MN0203', 'MN0301', 'MN0302',
    'MN0303', 'MN0401', 'MN0402', 'MN0501', 'MN0502', 'MN0601', 'MN0602', 'MN0603',
    'MN0604', 'MN0661', 'MN0701', 'MN0702', 'MN0703', 'MN0801', 'MN0802', 'MN0803',
    'MN0901', 'MN0902', 'MN0903', 'MN1001', 'MN1002', 'MN1101', 'MN1102', 'MN1191',
    'MN1201', 'MN1202', 'MN1203', 'MN1291', 'MN1292', 'MN6491',
];

// Only the original gallery needs to migrate bookmarks created before NTA codes were saved.
function withLegacyBookmarks<T>(codec: Codec<T>): Codec<T> {
    return {
        format: codec.format,
        parse(raw) {
            if (!raw) return codec.parse(raw);
            const codes = raw.split(',').map(token => /^\d+$/.test(token) ? legacyCodes[Number(token)] ?? token : token);
            return codec.parse(codes.join(','));
        },
    };
}

export function neighborhoodSelection(collection: import('geojson').FeatureCollection) {
    const { brushed, selected } = byCode(collection);
    return { brushed: withLegacyBookmarks(brushed), selected: withLegacyBookmarks(selected) };
}
