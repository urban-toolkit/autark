import { ensureAutkIds, type AutkId } from '@urban-toolkit/autk-core';
import type { FeatureCollection } from 'geojson';

export function districtRows(collection: FeatureCollection) {
    const areas = new Map<string, { id: AutkId; area: number }[]>();
    for (const { autkId, properties } of ensureAutkIds(collection).features) {
        const district: string = properties!.cdta2020;
        if (!areas.has(district)) areas.set(district, []);
        areas.get(district)!.push({ id: autkId, area: properties!.shape_area * (1.2 / 3937) ** 2 });
    }
    return [...areas].map(([code, values]) => {
        values.sort((a, b) => a.area - b.area);
        const mid = values.length / 2;
        const median = (values[Math.floor(mid)].area + values[Math.ceil(mid) - 1].area) / 2;
        return { code, ids: values.map(item => item.id), median: median.toFixed(2) + ' km²' };
    }).sort((a, b) => a.code.localeCompare(b.code));
}
