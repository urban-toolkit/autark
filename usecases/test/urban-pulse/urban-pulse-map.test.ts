import type { AutkId } from '@urban-toolkit/autk-core';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { FeatureCollection, Point } from 'geojson';
import type { UrbanPulseManifest } from '../../src/urban-pulse/data';
import manifestJson from '../fixtures/urban-pulse/manifest.json';

const fake = vi.hoisted(() => ({
    init: vi.fn(), loadCollection: vi.fn(), loadTiles: vi.fn(), getTileStats: vi.fn(),
    updateRenderInfo: vi.fn(), createNamedSelection: vi.fn(), events: { on: vi.fn() },
    fitBounds: vi.fn(), draw: vi.fn(), updateColorMap: vi.fn(), updateRaster: vi.fn(),
    getFeatureIndex: () => ({ idAt: (position: number) => position + 40 }),
    setLayerOrder: vi.fn(), destroy: vi.fn(), setSkipped: vi.fn(), setSelection: vi.fn(),
}));
const constructor = vi.hoisted(() => vi.fn());
vi.mock('@urban-toolkit/autk-map', () => ({
    AutkMap: class { constructor(...args: unknown[]) { constructor(...args); return fake; } },
    MapEvent: { NAMED_SELECTION: 'namedSelection', CLICK: 'click', HOVER: 'hover' },
    TILE_SOURCES: { osmLight: {} },
}));
import { HEATMAP_LAYER_ID, UrbanPulseMap } from '../../src/urban-pulse/map';

const manifest = manifestJson as UrbanPulseManifest;
const points: FeatureCollection<Point> = { type: 'FeatureCollection', features: [] };
const raster: FeatureCollection<null> = { type: 'FeatureCollection', features: [] };

beforeEach(() => {
    vi.clearAllMocks();
    fake.getTileStats.mockReturnValue({});
    fake.loadTiles.mockImplementation(() => {});
});

describe('Urban Pulse map styling and layer order', () => {
    it.each(manifest.datasets)('uses the same selection blue on $id and keeps heatmaps below points', async dataset => {
        const legend = dataset.id === 'sf';
        const view = new UrbanPulseMap({} as HTMLCanvasElement, legend);
        await view.init(dataset, points, manifest.heatmap);
        expect(constructor).toHaveBeenCalledWith(expect.anything(), { selectionColor: '#126a82', showUi: { selection: true, selectionFlow: false, legend } });
        expect(fake.createNamedSelection).toHaveBeenCalledWith(dataset.shortLabel);
        expect(fake.updateRenderInfo).toHaveBeenCalledWith('pulses', expect.objectContaining({ isClick: false, isHover: true }));
        view.applyHeatmap(raster);
        expect(fake.updateColorMap).toHaveBeenCalledWith(HEATMAP_LAYER_ID, { colorMap: expect.objectContaining({
            domainSpec: expect.objectContaining({ params: [0, manifest.heatmap.maxCountDomain] }),
        }) });
        expect(fake.setLayerOrder).toHaveBeenLastCalledWith(['extent', 'imagery', HEATMAP_LAYER_ID, 'pulses']);
        view.applyHeatmap(raster);
        expect(fake.loadCollection.mock.calls.filter(([id]) => id === HEATMAP_LAYER_ID)).toHaveLength(1);
    });

    it('hides unselected pulse IDs without highlighting and restores all on clear', async () => {
        const view = new UrbanPulseMap({} as HTMLCanvasElement);
        const pulses: FeatureCollection<Point> = { type: 'FeatureCollection', features: Array.from({ length: 3 }, (_, id) => ({
            type: 'Feature', id, geometry: { type: 'Point', coordinates: [0, 0] }, properties: {},
        })) };
        await view.init(manifest.datasets[0], pulses, manifest.heatmap);
        view.setVisiblePulses([41 as AutkId]);
        expect(fake.setSkipped).toHaveBeenLastCalledWith('pulses', [40, 42]);
        view.setVisiblePulses([]);
        expect(fake.setSkipped).toHaveBeenLastCalledWith('pulses', [40, 41, 42]);
        view.setVisiblePulses(null);
        expect(fake.setSkipped).toHaveBeenLastCalledWith('pulses', []);
        expect(fake.setSelection).not.toHaveBeenCalled();
    });

    it('places imagery underneath the heatmap and points if it loads on retry', async () => {
        fake.loadTiles.mockImplementationOnce(() => { throw new Error('Unavailable'); });
        const view = new UrbanPulseMap({} as HTMLCanvasElement);
        await view.init(manifest.datasets[0], points, manifest.heatmap);
        view.applyHeatmap(raster);
        expect(fake.setLayerOrder).toHaveBeenLastCalledWith(['extent', HEATMAP_LAYER_ID, 'pulses']);
        view.setBasemapVisible(true);
        expect(fake.setLayerOrder).toHaveBeenLastCalledWith(['extent', 'imagery', HEATMAP_LAYER_ID, 'pulses']);
    });
});
