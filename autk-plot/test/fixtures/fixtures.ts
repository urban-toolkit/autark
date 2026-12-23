import neighborhoods from './neighborhoods.json';
import type { Collection } from './synthetic';
import { fixtureId } from './ids';

export type { Collection } from './synthetic';
export { withSyntheticEvents, withSyntheticSeries } from './synthetic';

type Dataset = 'mnt_neighs_proj.geojson' | 'mnt_neighs_proj_landuse.geojson';

/** Recreate the original gallery rows in baseline order without importing application geometry. */
export function loadGalleryCollection(fileName: Dataset): Collection {
    return {
        type: 'FeatureCollection',
        features: neighborhoods.map(({ landuse, ...properties }, index) => ({
            type: 'Feature',
            autkId: fixtureId(index),
            geometry: null,
            properties: fileName === 'mnt_neighs_proj.geojson' ? properties : { ...properties, landuse },
        })),
    };
}
