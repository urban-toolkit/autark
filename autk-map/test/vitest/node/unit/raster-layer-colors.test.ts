import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  ColorMap,
  ColorMapDomainStrategy,
  ColorMapInterpolator,
  DEFAULT_TRANSFER_FUNCTION,
  buildTransferContext,
  computeAlphaByte,
} from '@urban-toolkit/autk-core';
import type { ResolvedDomain, TransferFunction } from '@urban-toolkit/autk-core';
import { RasterLayer } from '../../../../src/layer-raster';
import { AutkMap } from '../../../../src/map';
import type { Renderer } from '../../../../src/renderer';
import { PipelineTriangleRaster } from '../../../../src/pipeline-triangle-raster';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const WIDTH = 8;
const HEIGHT = 6;

/** A ramp from about -3.3 to 7.55, with no-data cells (NaN) in three corners. */
function ramp(): Float32Array {
  const values = new Float32Array(WIDTH * HEIGHT);
  for (let i = 0; i < values.length; i++) {
    values[i] = (i % WIDTH) * 1.25 - 4 + Math.floor(i / WIDTH) * 0.7;
  }
  values[0] = NaN;
  values[WIDTH - 1] = NaN;
  values[values.length - 1] = NaN;
  return values;
}

/** The domain `AutkMap.updateRaster` resolves for a raster before loading it. */
function minMax(values: Float32Array, interpolator: ColorMapInterpolator): ResolvedDomain {
  return ColorMap.resolveDomainFromData(values, { interpolator, domainSpec: { type: ColorMapDomainStrategy.MIN_MAX } });
}

/**
 * The RGBA `loadRaster` wrote when it called `ColorMap.getColor` once per
 * cell: the same domain and transfer context, and one call per cell that has
 * a value. A cell with no data is transparent black.
 */
function perCellRgba(
  values: Float32Array,
  interpolator: ColorMapInterpolator,
  computedDomain?: ResolvedDomain,
  transferFunction: TransferFunction = {},
): Float32Array {
  const valid = Array.from(values).filter((value) => !isNaN(value));
  const numeric = Array.isArray(computedDomain)
    && computedDomain.length > 0
    && computedDomain.every((value) => typeof value === 'number')
    ? computedDomain as number[]
    : null;
  const inDomain = numeric
    ? valid.filter((value) => value >= numeric[0] && value <= numeric[numeric.length - 1])
    : valid;
  const context = buildTransferContext(
    inDomain.length > 0 ? inDomain : valid,
    { ...DEFAULT_TRANSFER_FUNCTION, ...transferFunction },
  );
  const rgba = new Float32Array(values.length * 4);
  if (context.validCount === 0) return rgba;
  const domain = (numeric ?? [context.min, context.max]) as [number, number] | [number, number, number];
  values.forEach((value, i) => {
    if (isNaN(value)) return;
    const color = ColorMap.getColor(value, interpolator, domain);
    rgba.set([color.r, color.g, color.b, computeAlphaByte(value, context)], i * 4);
  });
  return rgba;
}

/** A raster layer that has loaded *values*, as `AutkMap.updateRaster` loads them. */
function loadedLayer(
  values: Float32Array,
  interpolator: ColorMapInterpolator,
  computedDomain?: ResolvedDomain,
  transferFunction?: TransferFunction,
): RasterLayer {
  const layer = new RasterLayer(
    { id: 'raster', typeLayer: 'raster' },
    {
      opacity: 1,
      colormap: {
        config: { interpolator, domainSpec: { type: ColorMapDomainStrategy.MIN_MAX } },
        computedDomain,
      },
    },
    { geometry: [], components: [], rasterResX: WIDTH, rasterResY: values.length / WIDTH },
  );
  if (transferFunction) layer.setTransferFunction(transferFunction);
  layer.loadRaster(values);
  return layer;
}

/** The bytes of a float array, so two rasters compare byte for byte. */
function bytesOf(values: Float32Array): Uint8Array {
  return new Uint8Array(values.buffer, values.byteOffset, values.byteLength);
}

describe('raster layer colors', () => {
  const cases: Array<[string, Float32Array, ColorMapInterpolator, ResolvedDomain | undefined, TransferFunction | undefined]> = [
    ['viridis over its min-max domain', ramp(), ColorMapInterpolator.SEQ_VIRIDIS,
      minMax(ramp(), ColorMapInterpolator.SEQ_VIRIDIS), undefined],
    ['reds with no domain resolved yet', ramp(), ColorMapInterpolator.SEQ_REDS, undefined, undefined],
    ['turbo over a reversed domain', ramp(), ColorMapInterpolator.SEQ_TURBO, [7.5, -3], undefined],
    ['blues over a domain narrower than the values', ramp(), ColorMapInterpolator.SEQ_BLUES, [-1, 3], undefined],
    ['red-blue over its min-max domain', ramp(), ColorMapInterpolator.DIV_RED_BLUE,
      minMax(ramp(), ColorMapInterpolator.DIV_RED_BLUE), undefined],
    ['red-blue centered on zero', ramp(), ColorMapInterpolator.DIV_RED_BLUE, [-3, 0, 7.5], undefined],
    ['spectral, reversed and centered on zero', ramp(), ColorMapInterpolator.DIV_SPECTRAL, [7.5, 0, -3], undefined],
    ['viridis with a linear, gamma-shaped opacity', ramp(), ColorMapInterpolator.SEQ_VIRIDIS,
      minMax(ramp(), ColorMapInterpolator.SEQ_VIRIDIS), { mode: 'linear', opacityMin: 0.2, opacityMax: 0.9, gamma: 2 }],
    ['linear opacity limited to the active range', ramp(), ColorMapInterpolator.SEQ_GREYS,
      [-2, 3], { mode: 'linear' }],
    ['linear opacity outside an empty active range', ramp(), ColorMapInterpolator.SEQ_GREYS,
      [10, 20], { mode: 'linear' }],
    ['magma with near-zero opacity', ramp(), ColorMapInterpolator.SEQ_MAGMA,
      minMax(ramp(), ColorMapInterpolator.SEQ_MAGMA), { mode: 'near-zero', zeroCenter: 1 }],
  ];

  it.each(cases)('colors %s as one ColorMap.getColor call per cell did', (_label, values, interpolator, domain, transfer) => {
    const expected = perCellRgba(values, interpolator, domain, transfer);
    expect(expected.some((channel) => channel !== 0)).toBe(true);

    const layer = loadedLayer(values, interpolator, domain, transfer);

    expect(bytesOf(layer.rasterData)).toEqual(bytesOf(expected));
  });

  it('maps numeric class codes through the configured domain and recolors without reloading', () => {
    const values = new Float32Array([30, 0, 10, 99, NaN, Infinity]);
    const layer = new RasterLayer({ id: 'cover', typeLayer: 'raster' }, {
      opacity: 1,
      colormap: { config: { interpolator: ColorMapInterpolator.SEQ_REDS, domainSpec: { type: ColorMapDomainStrategy.MIN_MAX } } },
    }, { geometry: [], components: [], rasterResX: 6, rasterResY: 1, raster: values });
    const loaded = layer.rasterValues;
    const map = Object.assign(Object.create(AutkMap.prototype) as AutkMap, {
      _layerManager: { searchByLayerId: () => layer },
      _ui: { refreshLegend: vi.fn() },
    });
    map.updateColorMap('cover', { colorMap: {
      type: 'categorical',
      domainSpec: { type: ColorMapDomainStrategy.USER, params: [0, 10, 20, 30] },
      colors: ['#ff0000', '#0000ff'],
    } });
    expect(layer.layerRenderInfo.colormap.computedLabels).toEqual(['0', '10', '20', '30']);
    expect([...layer.rasterData]).toEqual([
      0, 0, 255, 255, 255, 0, 0, 255, 0, 0, 255, 255,
      0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
    ]);
    map.updateColorMap('cover', { colorMap: { type: 'categorical', colors: ['#00ff00'] } });
    expect(layer.rasterValues).toBe(loaded);
    expect([...layer.rasterData.slice(0, 12)]).toEqual([0, 255, 0, 255, 0, 255, 0, 255, 0, 255, 0, 255]);
    map.updateColorMap('cover', { colorMap: { interpolator: ColorMapInterpolator.CAT_SET1 } });
    expect(layer.layerRenderInfo.colormap.config.colors).toBeUndefined();
    expect([...layer.rasterData.slice(0, 4)]).toEqual([152, 78, 163, 255]);
  });

  it('infers raster categories in first-seen order without NoData', () => {
    expect(minMax(new Float32Array([30, NaN, 10, 30, Infinity, 0]), ColorMapInterpolator.CAT_SET1))
      .toEqual(['30', '10', '0']);
  });

  it('leaves a raster with no values transparent', () => {
    const layer = loadedLayer(new Float32Array(WIDTH * HEIGHT).fill(NaN), ColorMapInterpolator.SEQ_VIRIDIS, [0, 1]);
    expect(bytesOf(layer.rasterData)).toEqual(bytesOf(new Float32Array(WIDTH * HEIGHT * 4)));
  });

  function rasterUpload(rasterData: Float32Array, width: number) {
    vi.stubGlobal('GPUTextureUsage', { TEXTURE_BINDING: 1, COPY_DST: 2 });
    vi.stubGlobal('GPUShaderStage', { FRAGMENT: 1 });
    const writeTexture = vi.fn((_texture: unknown, _data: Uint8Array) => {});
    const device = {
      createTexture: () => ({ createView: () => ({}) }),
      createBindGroupLayout: () => ({}),
      createSampler: () => ({}),
      createBindGroup: () => ({}),
      queue: { writeTexture },
    };
    const pipeline = new PipelineTriangleRaster({ device } as unknown as Renderer);
    const layer = { rasterData, rasterResX: width, rasterResY: rasterData.length / (4 * width), isCategoricalRaster: false } as RasterLayer;
    pipeline.createRasterUniformBindGroup(layer);
    return () => {
      writeTexture.mockClear();
      pipeline.updateRasterUniforms(layer);
      expect(writeTexture).toHaveBeenCalledTimes(1);
      return writeTexture.mock.calls[0][1];
    };
  }

  it('reuses the upload buffer without premultiplying layer colors twice', () => {
    const colors = [200, 100, 50, 255, 200, 100, 50, 128, 200, 100, 50, 0];
    const original = new Float32Array(colors);
    const multiplied = [200, 100, 50, 255, 100, 50, 25, 128, 0, 0, 0, 0];
    const upload = rasterUpload(original, 3);
    const first = upload();
    expect([...first]).toEqual(multiplied);
    expect(upload()).toBe(first);
    expect([...first]).toEqual(multiplied);
    expect([...original]).toEqual(colors);
  });

  it('matches byte conversion followed by rounding for every channel and alpha pair', () => {
    const input = new Float32Array(256 * 256 * 4);
    for (let alpha = 0; alpha < 256; alpha++) {
      for (let color = 0; color < 256; color++) {
        const offset = 4 * (alpha * 256 + color);
        input.set([color, 255 - color, color + 0.75, alpha + 0.25], offset);
      }
    }
    const expected = new Uint8Array(input);
    for (let i = 0; i < expected.length; i += 4) {
      const alpha = expected[i + 3];
      for (let c = i; c < i + 3; c++) expected[c] = Math.round(expected[c] * alpha / 255);
    }
    const upload = rasterUpload(input, 256);
    const actual = upload();
    expect(actual.length).toBe(expected.length);
    expect(actual.findIndex((value, index) => value !== expected[index])).toBe(-1);
  });

  it('keeps the loaded band, legend and colors together when the application reuses its buffer', () => {
    const values = ramp();
    const original = values.slice();
    const layer = loadedLayer(new Float32Array(WIDTH * HEIGHT), ColorMapInterpolator.SEQ_GREYS);
    const map = Object.assign(Object.create(AutkMap.prototype) as AutkMap, {
      _layerManager: { searchByLayerId: () => layer },
      _ui: { refreshLegend: vi.fn(), refreshLayerList: vi.fn() },
    });
    const collection = { type: 'FeatureCollection' as const, features: [
      { type: 'Feature' as const, geometry: null, properties: { rain: values } },
    ] };
    map.updateRaster('raster', { collection, property: 'rain' });
    const domain = minMax(original, ColorMapInterpolator.SEQ_GREYS);
    values.fill(NaN);
    expect(layer.layerRenderInfo.colormap.computedDomain).toEqual(domain);
    expect(bytesOf(layer.rasterData)).toEqual(bytesOf(perCellRgba(original, ColorMapInterpolator.SEQ_GREYS, domain)));

    const snapshot = layer.rasterValues;
    map.updateColorMap('raster', { colorMap: { interpolator: ColorMapInterpolator.SEQ_VIRIDIS } });
    expect(layer.rasterValues).toBe(snapshot);
    expect(layer.layerRenderInfo.colormap.computedDomain).toEqual(domain);
    expect(bytesOf(layer.rasterData)).toEqual(bytesOf(perCellRgba(original, ColorMapInterpolator.SEQ_VIRIDIS, domain)));

    map.updateRaster('raster', { collection, property: 'rain' });
    expect(layer.rasterData.every(channel => channel === 0)).toBe(true);
  });

  it('retains category names until deferred coloring finishes', () => {
    const layer = loadedLayer(new Float32Array(WIDTH * HEIGHT), ColorMapInterpolator.CAT_SET1, ['Water', 'Forest']);
    const names = ['Water', 'Forest'];
    layer.setCategoryNames(names);
    names.reverse();
    const first = ColorMap.getColorArray(ColorMapInterpolator.CAT_SET1, 2, ['Water', 'Forest'])[0];
    expect([...layer.rasterData.slice(0, 4)]).toEqual([first.r, first.g, first.b, 255]);
  });

  it('discards pending scalar colors when an RGBA image replaces the band', () => {
    const layer = loadedLayer(ramp(), ColorMapInterpolator.SEQ_GREYS);
    const rgba = new Float32Array(WIDTH * HEIGHT * 4).fill(125);
    layer.loadRaster(rgba);
    rgba.fill(0);
    expect(layer.rasterData.every(channel => channel === 125)).toBe(true);
  });

  it('works out the color of a repeated value once', () => {
    const values = Float32Array.from({ length: WIDTH * HEIGHT }, (_, i) => (i % 5 === 4 ? NaN : [40, 0, 200, 40][i % 5]));
    const expected = perCellRgba(values, ColorMapInterpolator.SEQ_GREYS, [0, 200]);
    const colored: number[] = [];
    const build = ColorMap.getColorFunction.bind(ColorMap);
    vi.spyOn(ColorMap, 'getColorFunction').mockImplementation((...args) => {
      const colorOf = build(...args);
      return (value) => {
        colored.push(value);
        return colorOf(value);
      };
    });

    const layer = loadedLayer(values, ColorMapInterpolator.SEQ_GREYS, [0, 200]);

    expect(bytesOf(layer.rasterData)).toEqual(bytesOf(expected));
    expect(colored.sort((a, b) => a - b)).toEqual([0, 40, 200]);
  });

  it('colors a raster with more values than a 16-bit band can hold as one call per cell did', () => {
    const values = Float32Array.from({ length: 2 ** 16 + WIDTH }, (_, i) => (i === 3 ? NaN : i / 8));
    const domain = minMax(values, ColorMapInterpolator.SEQ_GREYS);

    const expected = perCellRgba(values, ColorMapInterpolator.SEQ_GREYS, domain);

    const { rasterData } = loadedLayer(values, ColorMapInterpolator.SEQ_GREYS, domain);

    expect(rasterData).toHaveLength(expected.length);
    expect(rasterData.findIndex((channel, i) => channel !== expected[i])).toBe(-1);
  });

  it('finds the range of a raster from each of its values once, and percentiles from every cell', () => {
    const values = new Float32Array([5, 5, 5, 5, 5, 5, 5, 200, NaN, 1]);
    const layer = loadedLayer(ramp(), ColorMapInterpolator.SEQ_GREYS);
    const resolve = vi.spyOn(ColorMap, 'resolveDomainFromData');

    expect(layer.resolveColorDomain(values, {
      interpolator: ColorMapInterpolator.SEQ_GREYS, domainSpec: { type: ColorMapDomainStrategy.MIN_MAX },
    })).toEqual([1, 200]);
    expect(resolve.mock.lastCall?.[0]).toEqual([5, 200, 1]);

    expect(layer.resolveColorDomain(values, {
      interpolator: ColorMapInterpolator.SEQ_GREYS, domainSpec: { type: ColorMapDomainStrategy.PERCENTILE, params: [25, 50] },
    })).toEqual([5, 5]);
    expect(resolve.mock.lastCall?.[0]).toBe(values);
  });

  it('builds the color scale once per raster, not once per cell', () => {
    const values = ramp();
    const domain = minMax(values, ColorMapInterpolator.SEQ_VIRIDIS);
    const builds = vi.spyOn(ColorMap as any, 'buildInterpolator');

    const layer = loadedLayer(values, ColorMapInterpolator.SEQ_VIRIDIS, domain);
    expect(layer.rasterData).toBe(layer.rasterData);
    expect(builds).toHaveBeenCalledTimes(1);

    layer.loadRaster(values);
    expect(layer.rasterData).toBe(layer.rasterData);
    expect(builds).toHaveBeenCalledTimes(2);
  });

  it('colors a raster that gets its color map before it is drawn once, in those colors', () => {
    const values = ramp();
    const layer = loadedLayer(new Float32Array(WIDTH * HEIGHT), ColorMapInterpolator.SEQ_REDS);
    const map = Object.assign(Object.create(AutkMap.prototype) as AutkMap, {
      _layerManager: { searchByLayerId: () => layer },
      _ui: { refreshLegend: vi.fn(), refreshLayerList: vi.fn() },
    });
    const builds = vi.spyOn(ColorMap as any, 'buildInterpolator');

    map.updateRaster('raster', {
      collection: { type: 'FeatureCollection', features: [{ type: 'Feature', geometry: null, properties: { rain: values } }] },
      property: 'rain',
    });
    map.updateColorMap('raster', { colorMap: { interpolator: ColorMapInterpolator.SEQ_VIRIDIS } });
    expect(builds).not.toHaveBeenCalled();

    const drawn = bytesOf(layer.rasterData);
    expect(builds).toHaveBeenCalledTimes(1);
    expect(drawn).toEqual(bytesOf(perCellRgba(values, ColorMapInterpolator.SEQ_VIRIDIS, minMax(values, ColorMapInterpolator.SEQ_VIRIDIS))));
  });
});
