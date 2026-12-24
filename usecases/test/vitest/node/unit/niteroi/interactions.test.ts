import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FeatureCollection } from 'geojson';

const mocks = vi.hoisted(() => ({
    niteroiMap: { init: vi.fn(), onSelection: vi.fn(), highlight: vi.fn(), updateThematic: vi.fn() },
    niteroiPlot: { onSelection: vi.fn(), setSelection: vi.fn(), updateTimeseries: vi.fn() },
}));

vi.mock('../../../../../src/niteroi/data', () => ({ NiteroiData: class {
    load = vi.fn();
    db = { getLayer: async () => ({ type: 'FeatureCollection', features: [] }),
        getRaster: async () => ({ type: 'FeatureCollection', features: [] }), getLayersMetadata: () => [] };
} }));
vi.mock('../../../../../src/niteroi/compute', () => ({ computeLstRegression: async (data: FeatureCollection) => data }));
vi.mock('../../../../../src/niteroi/map', () => ({ NiteroiMap: class { constructor() { return mocks.niteroiMap; } } }));
vi.mock('../../../../../src/niteroi/plot', () => ({ NiteroiPlots: class { constructor() { return mocks.niteroiPlot; } } }));

import { NiteroiApp } from '../../../../../src/niteroi/app';

const canvas = {} as HTMLCanvasElement;
const host = {} as HTMLElement;
const onProgress = vi.fn();

beforeEach(() => vi.clearAllMocks());
afterEach(() => vi.useRealTimers());

describe('Niterói linked selection', () => {
    it('picking cancels an older pending brush update', async () => {
        vi.useFakeTimers();
        const app = new NiteroiApp();
        await app.init({ canvas, scatterHost: host, lineHost: host, onProgress });
        const brush = mocks.niteroiPlot.onSelection.mock.calls[0][0];
        const pick = mocks.niteroiMap.onSelection.mock.calls[0][0];
        brush([1]);
        pick([2]);
        vi.runAllTimers();
        expect(mocks.niteroiPlot.updateTimeseries.mock.calls).toEqual([[[2]]]);
        expect(mocks.niteroiPlot.setSelection).toHaveBeenCalledWith([2]);
    });
});
