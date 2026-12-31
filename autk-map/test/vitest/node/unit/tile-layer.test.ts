import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Camera, ColorMap, ColorMapDomainStrategy, ColorMapInterpolator } from '@urban-toolkit/autk-core';
import { TileLayer } from '../../../../src/layer-tiles';
import { LayerManager } from '../../../../src/layer-manager';
import { WEB_MERCATOR_EXTENT, lonLatToCrs } from '@urban-toolkit/autk-core';
import type { LayerInfo, LayerRenderInfo } from '../../../../src/types-layers';
import type { Renderer } from '../../../../src/renderer';
import type { TileIndex } from '../../../../src/tile-index';
import type { TileSource } from '../../../../src/tile-source';
import type { BandTileSource, RasterColorStyle } from '../../../../src/raster-bands';

// ── A device that records instead of drawing ─────────────────────────────────

interface Fake { id: number; label?: string; destroyed: boolean; destroy: () => void; createView: () => unknown }
let nextId = 0;
const fake = (label?: string): Fake => ({ id: nextId++, label, destroyed: false, destroy() { this.destroyed = true; }, createView: () => ({}) });

function fakeRenderer() {
  const textures: Fake[] = [];
  const buffers: Fake[] = [];
  const bindGroups: Array<{ id: number; label?: string }> = [];
  const writes: Array<{ label?: string; data: ArrayBufferView }> = [];
  const device = {
    limits: { maxTextureArrayLayers: 256, maxTextureDimension2D: 8192 },
    pushErrorScope: vi.fn(),
    popErrorScope: vi.fn(async (): Promise<GPUError | null> => null),
    createShaderModule: () => fake(),
    createBuffer: (d: { label?: string }) => { const b = fake(d.label); buffers.push(b); return b; },
    createBindGroupLayout: () => fake(),
    createPipelineLayout: () => fake(),
    createRenderPipeline: () => fake(),
    createSampler: () => fake(),
    createTexture: (d: { label?: string }) => { const t = fake(d.label); textures.push(t); return t; },
    createBindGroup: (d: { label?: string }) => {
      const bg = { id: nextId++, label: d.label };
      bindGroups.push(bg);
      return bg;
    },
    queue: {
      writeBuffer: (buffer: Fake, _o: number, data: ArrayBufferView) => writes.push({ label: buffer.label, data }),
      writeTexture: () => {},
      copyExternalImageToTexture: () => {},
    },
  };
  const style = {
    getColor: () => ({ r: 1, g: 1, b: 1 }),
    getHighlightColor: () => ({ r: 1, g: 0, b: 0 }),
    getHoverColor: () => ({ r: 0, g: 1, b: 0 }),
    getInvalidValueColor: () => ({ r: 0, g: 0, b: 0 }),
  };
  const everywhere = { label: 'Everywhere' };
  const renderer = { device, maskFor: () => everywhere, canvasFormat: 'bgra8unorm', sampleCount: 4, style, cssWidth: 1600, cssHeight: 1000 } as unknown as Renderer;
  return { renderer, textures, buffers, bindGroups, writes };
}

function fakePass() {
  const calls: Array<{ bindGroup: unknown; indexCount: number; firstIndex: number; baseVertex: number }> = [];
  /** Draws of the selected and hovered tiles: the buffer each reads, and its quads or outline segments. */
  const marks: Array<{ buffer?: string; count: number }> = [];
  let current: unknown = null;
  let vertices: string | undefined;
  const pass = {
    setPipeline: () => {}, setIndexBuffer: () => {},
    setVertexBuffer: (slot: number, buffer: Fake) => { if (slot === 0) vertices = buffer.label; },
    setBindGroup: (slot: number, bg: unknown) => { if (slot === 2) current = bg; },
    drawIndexed: (indexCount: number, _i: number, firstIndex: number, baseVertex: number) =>
      calls.push({ bindGroup: current, indexCount, firstIndex, baseVertex }),
    draw: (_vertices: number, count: number) => marks.push({ buffer: vertices, count }),
  };
  return { pass: pass as unknown as GPURenderPassEncoder, calls, marks };
}

// ── Network and images ───────────────────────────────────────────────────────

interface Request { url: string; settle: () => Promise<void>; fail: (status: number) => Promise<void>; reply: (status: number) => void }
let requests: Request[] = [];
let closed = 0;
/** Real `fetch` rejects when its signal aborts; set to false to model a download that finishes anyway. */
let honourAbort = true;

beforeEach(() => {
  vi.stubGlobal('GPUBufferUsage', { VERTEX: 1, COPY_DST: 2, INDEX: 4, UNIFORM: 8 });
  vi.stubGlobal('GPUTextureUsage', { TEXTURE_BINDING: 1, COPY_DST: 2, RENDER_ATTACHMENT: 4 });
  vi.stubGlobal('GPUShaderStage', { VERTEX: 1, FRAGMENT: 2 });
  requests = [];
  closed = 0;
  honourAbort = true;
  vi.stubGlobal('fetch', (url: string, init?: { signal?: AbortSignal }) => new Promise((resolve, reject) => {
    if (honourAbort) init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
    const reply = (status: number) => resolve({ ok: status < 400, status, blob: async () => ({}) });
    // `settle` and `fail` wait on a real timer so decoding finishes; with fake timers use `reply`.
    const respond = (status: number) => async () => {
      reply(status);
      await new Promise((r) => setTimeout(r, 0));
    };
    requests.push({ url, settle: respond(200), fail: (status: number) => respond(status)(), reply });
  }));
  vi.stubGlobal('createImageBitmap', async () => ({ width: 256, height: 256, close: () => { closed++; } }));
});
afterEach(() => vi.unstubAllGlobals());

// ── Fixtures ─────────────────────────────────────────────────────────────────

const INFO: LayerInfo = { id: 'imagery', typeLayer: 'tiles' };
const RENDER: LayerRenderInfo = { opacity: 1, colormap: { config: { interpolator: 'seq-reds' } as never }, isSkip: false };
const ORIGIN = lonLatToCrs('EPSG:3395', -43.2, -22.9);
const SOURCE = { urlTemplate: 'https://t.example/{z}/{x}/{y}.png', attribution: '© Example', maxZoom: 19 };

function camera(height: number, tilt = 0): Camera {
  const cam = new Camera({ eye: [0, 0, height], lookAt: [0, 0, 0], up: [0, 1, 0] });
  cam.pitch(-tilt); // leans the view towards the horizon; past about 1.9 it sees only sky
  cam.resize(1600, 1000);
  cam.update();
  return cam;
}

function makeLayer({ origin = ORIGIN, ...extra }: { origin?: readonly number[] | null; [k: string]: unknown } = {}) {
  vi.spyOn(ColorMap, 'getColorMap').mockReturnValue([0, 0, 0, 0]);
  const gpu = fakeRenderer();
  const layer = new TileLayer(INFO, RENDER, { source: SOURCE, maxTiles: 4, ...extra }, () => origin ?? undefined);
  const changes = vi.fn();
  layer.setChangeListener(changes);
  layer.createPipeline(gpu.renderer);
  return { layer, changes, ...gpu };
}

const flush = () => new Promise((r) => setTimeout(r, 0));

describe('TileLayer', () => {
  it('exposes the attribution', () => {
    expect(makeLayer().layer.attribution).toEqual([{ text: '© Example' }]);
  });

  it('rejects an invalid source when it is created', () => {
    expect(() => new TileLayer(INFO, RENDER, { source: { urlTemplate: 'https://t/{z}/{x}', attribution: 'a' } }, () => ORIGIN)).toThrow(/\{y\}/);
  });

  it('requests nothing until the map has an origin', () => {
    const { layer } = makeLayer({ origin: null });
    layer.prepareRender(camera(2000));
    expect(requests).toHaveLength(0);
  });

  it('requests the visible tiles and their parents', () => {
    const { layer } = makeLayer();
    layer.prepareRender(camera(2000));
    expect(requests.length).toBeGreaterThan(0);
    const zooms = requests.map((r) => Number(r.url.split('/').slice(-3)[0]));
    expect(Math.max(...zooms) - Math.min(...zooms)).toBe(1);
    // The parent level goes out first.
    expect(zooms[0]).toBe(Math.min(...zooms));
    for (const r of requests) expect(r.url).toMatch(/^https:\/\/t\.example\/\d+\/\d+\/\d+\.png$/);
  });

  it('asks for the same tiles by their edges as by their numbers, and draws them', async () => {
    const show = async (urlTemplate: string) => {
      requests = [];
      const { layer } = makeLayer({ source: { ...SOURCE, urlTemplate } });
      layer.prepareRender(camera(2000));
      const urls = requests.map((r) => r.url);
      for (const r of [...requests]) await r.settle();
      await flush();
      layer.prepareRender(camera(2000));
      const { pass, calls } = fakePass();
      layer.renderPass(camera(2000), pass);
      return { urls, drawn: calls.length };
    };
    const byNumbers = await show('https://t.example/{z}/{x}/{y}.png');
    const byEdges = await show('https://t.example/export?bbox={bbox-epsg-3857}&size=256,256');

    const numbered = byEdges.urls.map((url) => {
      const [west, , east, north] = new URL(url).searchParams.get('bbox')!.split(',').map(Number) as [number, number, number, number];
      const width = east - west;
      const z = Math.round(Math.log2((2 * WEB_MERCATOR_EXTENT) / width));
      return `https://t.example/${z}/${Math.round((west + WEB_MERCATOR_EXTENT) / width)}/${Math.round((WEB_MERCATOR_EXTENT - north) / width)}.png`;
    });
    expect(numbered).toEqual(byNumbers.urls);
    expect(byEdges.drawn).toBeGreaterThan(0);
    expect(byEdges.drawn).toBe(byNumbers.drawn);
  });

  it('draws loaded tiles, asks for a frame and closes the decoded images', async () => {
    const { layer, changes, textures: allTextures } = makeLayer();
    layer.prepareRender(camera(2000));
    const wanted = requests.length;
    for (const r of [...requests]) await r.settle();
    await flush();

    expect(changes).toHaveBeenCalled();
    const textures = allTextures.filter((t) => t.label === 'Tile texture');
    expect(textures).toHaveLength(wanted);
    expect(closed).toBe(wanted);

    layer.prepareRender(camera(2000));
    const { pass, calls } = fakePass();
    layer.renderPass(camera(2000), pass);
    expect(calls.length).toBeGreaterThan(0);
    expect(calls.length).toBeLessThanOrEqual(4);
    for (const c of calls) expect(c.indexCount).toBeGreaterThan(0);
  });

  it('uploads tile images with their colors multiplied by alpha, as the raster shader reads them', async () => {
    const { layer, renderer } = makeLayer();
    const upload = vi.spyOn(renderer.device.queue, 'copyExternalImageToTexture');
    layer.prepareRender(camera(2000));
    try {
      requests[0]!.reply(200);
      await vi.waitFor(() => expect(upload).toHaveBeenCalled());
      for (const [, destination] of upload.mock.calls) expect(destination.premultipliedAlpha).toBe(true);
    } finally {
      layer.destroy();
      upload.mockRestore();
    }
  });

  it('draws a loading tile with its parent image', async () => {
    const { layer, bindGroups: allBindGroups, writes } = makeLayer();
    const bindGroups = () => allBindGroups.filter((b) => b.label === 'Tile bind group');
    layer.prepareRender(camera(2000));
    const maxZoom = Math.max(...requests.map((r) => Number(r.url.split('/').slice(-3)[0])));
    const parents = requests.filter((r) => Number(r.url.split('/').slice(-3)[0]) < maxZoom);
    for (const r of parents) await r.settle();
    await flush();

    layer.prepareRender(camera(2000));
    const { pass, calls } = fakePass();
    layer.renderPass(camera(2000), pass);

    expect(calls.length).toBeGreaterThan(0);
    const parentBindGroups = new Set(bindGroups());
    for (const c of calls) expect(parentBindGroups.has(c.bindGroup as never)).toBe(true);
    expect(bindGroups()).toHaveLength(parents.length);

    // The texture coordinates select a quarter of the parent image.
    const uv = [...writes].reverse().find((w) => w.label === 'Tile texture coordinate buffer')!.data as Float32Array;
    const used = uv.subarray(0, 8);
    expect(Math.max(...used) - Math.min(...used)).toBeLessThanOrEqual(1);
    expect([...used].some((v) => v === 0.5)).toBe(true);
  });

  it('does nothing for an orthographic camera that was never given a viewport', () => {
    const overlay = new Camera();
    overlay.setOrthographicBounds(-1000, 1000, -1000, 1000);
    expect(overlay.getViewportWidth()).toBe(0);

    const { layer } = makeLayer();
    layer.prepareRender(overlay);
    expect(requests).toHaveLength(0);
    expect(layer.stats).toMatchObject({ selectedTiles: 0, zoom: null, requests: 0, idle: true });
    const { pass, calls } = fakePass();
    layer.renderPass(overlay, pass);
    expect(calls).toHaveLength(0);
  });

  it('selects tiles for the terrain overlay camera once it has a viewport', () => {
    // The terrain path draws layers with an orthographic camera resized to the overlay's pixel rectangle.
    const overlay = new Camera();
    overlay.setOrthographicBounds(-2000, 2000, -1500, 1500);
    overlay.resize(1600, 1200);

    const { layer } = makeLayer({ maxTiles: 64 });
    layer.prepareRender(overlay);
    expect(requests.length).toBeGreaterThan(0);
    expect(layer.stats.selectedTiles).toBeGreaterThan(0);
    expect(layer.stats.zoom).not.toBeNull();
  });

  it('draws nothing while nothing has loaded', () => {
    const { layer } = makeLayer();
    layer.prepareRender(camera(2000));
    const { pass, calls } = fakePass();
    layer.renderPass(camera(2000), pass);
    expect(calls).toHaveLength(0);
  });

  it('does not draw a tile that failed for good, and warns only a few times', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { layer } = makeLayer();
    layer.prepareRender(camera(2000));
    for (const r of [...requests]) await r.fail(404);
    await flush();
    expect(warn.mock.calls.length).toBeGreaterThan(0);
    expect(warn.mock.calls.length).toBeLessThanOrEqual(3);
    expect(String(warn.mock.calls[0]![0])).toContain("Tile layer 'imagery'");
    const { pass, calls } = fakePass();
    layer.prepareRender(camera(2000));
    layer.renderPass(camera(2000), pass);
    expect(calls).toHaveLength(0);
  });

  it('writes opacity through the render-state uniforms', () => {
    const { layer, writes } = makeLayer();
    layer.updateLayerRenderInfo({ opacity: 0.4 });
    const { pass } = fakePass();
    layer.prepareRender(camera(2000));
    layer.renderPass(camera(2000), pass);
    expect(writes.some((w) => w.data instanceof Float32Array && w.data.length === 1 && Math.abs(w.data[0]! - 0.4) < 1e-6)).toBe(true);
  });

  it('keeps the tiles in view even when they exceed the cache, and frees them after the view moves', async () => {
    const { layer, textures } = makeLayer({ maxCachedTiles: 2 });
    const tileTextures = () => textures.filter((t) => t.label === 'Tile texture');
    layer.prepareRender(camera(2000));
    for (const r of [...requests]) await r.settle();
    await flush();
    const loaded = tileTextures().length;
    expect(loaded).toBeGreaterThan(2);

    for (let i = 0; i < 3; i++) layer.prepareRender(camera(2000));
    expect(tileTextures().filter((t) => t.destroyed)).toHaveLength(0);

    // Looking at the sky admits no new tile, so only the end of the frame can free the old ones.
    layer.prepareRender(camera(2000, 2.2));
    expect(tileTextures().filter((t) => t.destroyed)).toHaveLength(loaded - 2);
  });

  it('destroys textures and buffers and stops loading', async () => {
    const { layer, textures: allTextures } = makeLayer();
    layer.prepareRender(camera(2000));
    for (const r of [...requests].slice(0, 2)) await r.settle();
    await flush();
    const textures = allTextures.filter((t) => t.label === 'Tile texture');
    expect(textures.length).toBeGreaterThan(0);

    layer.destroy();
    expect(textures.every((t) => t.destroyed)).toBe(true);

    const count = requests.length;
    layer.prepareRender(camera(2000));
    expect(requests).toHaveLength(count);
  });
});

describe('tile layer statistics', () => {
  const MIB = 1024 * 1024;

  it('reports a layer that has not selected anything yet', () => {
    const { layer } = makeLayer();
    expect(layer.stats).toMatchObject({
      visible: true, zoom: null, wantedZoom: null, selectedTiles: 0, readyTiles: 0, fallbackTiles: 0, missingTiles: 0,
      cachedTextures: 0, textureBytes: 0, requests: 0, cacheReuses: 0, evictions: 0, idle: true,
    });
    expect(layer.stats.cacheLimit).toBe(256);
  });

  it('splits the selection into own image, ancestor image and missing, and they add up', async () => {
    const { layer } = makeLayer();
    layer.prepareRender(camera(2000));
    const loading = layer.stats;
    expect(loading.selectedTiles).toBeGreaterThan(0);
    expect(loading).toMatchObject({ readyTiles: 0, fallbackTiles: 0, missingTiles: loading.selectedTiles, idle: false });
    expect(loading.requests).toBe(requests.length);
    expect(loading.zoom).toBeGreaterThan(0);

    const maxZoom = Math.max(...requests.map((r) => Number(r.url.split('/').slice(-3)[0])));
    for (const r of requests.filter((r) => Number(r.url.split('/').slice(-3)[0]) < maxZoom)) await r.settle();
    await flush();
    layer.prepareRender(camera(2000));
    const parents = layer.stats;
    expect(parents.fallbackTiles).toBeGreaterThan(0);
    expect(parents.readyTiles + parents.fallbackTiles + parents.missingTiles).toBe(parents.selectedTiles);

    for (const r of [...requests]) await r.settle();
    await flush();
    layer.prepareRender(camera(2000));
    const done = layer.stats;
    expect(done).toMatchObject({ readyTiles: done.selectedTiles, fallbackTiles: 0, missingTiles: 0, activeRequests: 0, queuedRequests: 0, waitingRetries: 0, idle: true });
  });

  it('is idle only once a frame has taken the last tiles', async () => {
    const { layer } = makeLayer();
    layer.prepareRender(camera(2000));
    for (const r of [...requests]) await r.settle();
    await flush();
    // Every tile is here, but the last frame was drawn without them.
    expect(layer.stats).toMatchObject({ readyTiles: 0, activeRequests: 0, queuedRequests: 0, waitingRetries: 0, idle: false });

    layer.prepareRender(camera(2000));
    expect(layer.stats).toMatchObject({ readyTiles: layer.stats.selectedTiles, idle: true });
  });

  it('is idle without another frame when nothing new came to draw', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const failed = makeLayer({ maxTiles: 1 }).layer;
    failed.prepareRender(camera(2000));
    for (const r of [...requests]) await r.fail(404);
    await flush();
    expect(failed.stats.idle).toBe(true);

    requests = [];
    const hidden = makeLayer({ maxTiles: 1 }).layer;
    hidden.prepareRender(camera(2000));
    for (const r of [...requests]) await r.settle();
    await flush();
    hidden.updateLayerRenderInfo({ isSkip: true });
    expect(hidden.stats).toMatchObject({ visible: false, idle: true });
  });

  it('estimates texture memory from the real tile size', async () => {
    const { layer } = makeLayer();
    layer.prepareRender(camera(2000));
    for (const r of [...requests]) await r.settle();
    await flush();
    const { cachedTextures, textureBytes } = layer.stats;
    expect(cachedTextures).toBe(requests.length);
    expect(textureBytes).toBe(cachedTextures * 256 * 256 * 4);
    expect(textureBytes / MIB).toBeCloseTo(cachedTextures * 0.25, 6);
  });

  it('refines tilted flat views while keeping the overlay selector uniform', () => {
    const view = camera(4000, 1.18);
    const viewport = [1600, 1000] as const;
    const { layer } = makeLayer({ maxTiles: 64 });
    layer.prepareRender(view, viewport);
    const uniform = layer.stats.zoom!;
    layer.prepareRender(view);
    const flat = layer.stats;
    expect(flat.zoom).toBeGreaterThan(uniform);
    expect(flat.selectedTiles).toBeLessThanOrEqual(64);
    for (let i = 0; i < 3; i++) layer.prepareRender(view);
    expect(layer.stats.selectedTiles).toBe(flat.selectedTiles);
    expect(layer.stats.requests).toBe(flat.requests);
    layer.prepareRender(view, viewport);
    expect(layer.stats.zoom).toBe(uniform);
  });

  it('shows when the tile cap made the tiles coarser than the view asked for', () => {
    const free = makeLayer({ maxTiles: 1000 }).layer;
    free.prepareRender(camera(2000));
    expect(free.stats.wantedZoom).toBe(free.stats.zoom);

    const capped = makeLayer({ maxTiles: 4 }).layer;
    capped.prepareRender(camera(2000));
    expect(capped.stats.zoom).toBeLessThan(capped.stats.wantedZoom!);
    expect(capped.stats.wantedZoom).toBe(free.stats.zoom);
  });

  it('flags a selection that was cut to the tile cap', () => {
    const narrow = { urlTemplate: 'https://t.example/{z}/{x}/{y}.png', attribution: 'a', minZoom: 19, maxZoom: 19 };
    const { layer } = makeLayer({ source: narrow, maxTiles: 4 });
    layer.prepareRender(camera(200000));
    expect(layer.stats).toMatchObject({ truncated: true, zoom: 19 });
    expect(layer.stats.selectedTiles).toBeLessThanOrEqual(4);
  });

  it('counts a reuse when hidden tiles are shown again, with no new requests', async () => {
    const { layer } = makeLayer();
    layer.prepareRender(camera(2000));
    for (const r of [...requests]) await r.settle();
    await flush();
    layer.prepareRender(camera(2000));
    const before = layer.stats;
    expect(before.cacheReuses).toBe(0);

    layer.updateLayerRenderInfo({ isSkip: true });
    expect(layer.stats).toMatchObject({ visible: false, selectedTiles: 0, activeRequests: 0 });
    layer.updateLayerRenderInfo({ isSkip: false });
    layer.prepareRender(camera(2000));
    const after = layer.stats;
    expect(after.cacheReuses).toBe(before.selectedTiles + (before.cachedTextures - before.selectedTiles));
    expect(after.requests).toBe(before.requests);
    expect(after.readyTiles).toBe(before.readyTiles);
    layer.prepareRender(camera(2000)); // another frame of the same view is not another reuse
    expect(layer.stats.cacheReuses).toBe(after.cacheReuses);
  });

  it('counts the textures the cache destroyed to make room', async () => {
    const { layer, textures } = makeLayer({ maxCachedTiles: 2 });
    layer.prepareRender(camera(2000));
    for (const r of [...requests]) await r.settle();
    await flush();
    const loaded = layer.stats.cachedTextures;
    layer.prepareRender(camera(2000, 2.2)); // looking at the sky frees the cache down to its limit
    const destroyed = textures.filter((t) => t.label === 'Tile texture' && t.destroyed).length;
    expect(layer.stats).toMatchObject({ cachedTextures: 2, evictions: loaded - 2 });
    expect(layer.stats.evictions).toBe(destroyed); // the counter matches what was actually freed
  });

  it('shows tiles that are waiting to retry, and is not idle while they wait', async () => {
    vi.useFakeTimers();
    const { layer } = makeLayer({ maxTiles: 1 });
    layer.prepareRender(camera(2000));
    for (const r of [...requests]) r.reply(500); // a transient server error
    await vi.advanceTimersByTimeAsync(0);
    expect(layer.stats.waitingRetries).toBeGreaterThan(0);
    expect(layer.stats.idle).toBe(false);
    expect(layer.stats.activeRequests).toBe(0);
    vi.useRealTimers();
  });

  it('is cheap to read and never asks for a frame', async () => {
    const { layer, changes } = makeLayer();
    layer.prepareRender(camera(2000));
    changes.mockClear();
    for (let i = 0; i < 50; i++) void layer.stats;
    expect(changes).not.toHaveBeenCalled();
  });
});

describe('hiding a tile layer', () => {
  const hide = (layer: TileLayer) => layer.updateLayerRenderInfo({ isSkip: true });
  const show = (layer: TileLayer) => layer.updateLayerRenderInfo({ isSkip: false });
  const tileTextures = (textures: Array<{ label?: string; destroyed: boolean }>) => textures.filter((t) => t.label === 'Tile texture');

  afterEach(() => vi.useRealTimers());

  it('cancels queued and in-flight requests', async () => {
    const { layer, changes, textures } = makeLayer({ maxTiles: 40 });
    layer.prepareRender(camera(2000));
    const started = [...requests];
    expect(layer.pendingTiles).toBeGreaterThan(started.length); // more than the loader runs at once, so some are queued

    hide(layer);
    changes.mockClear();
    await flush();
    expect(layer.pendingTiles).toBe(0);

    for (const r of started) await r.settle(); // too late: the requests were aborted
    await flush();
    expect(requests).toHaveLength(started.length); // nothing new was requested
    expect(tileTextures(textures)).toHaveLength(0);
    expect(changes).not.toHaveBeenCalled(); // and no frame was asked for
  });

  it('spends no GPU work on a tile that finishes downloading after it was cancelled', async () => {
    honourAbort = false;
    const { layer, changes, textures } = makeLayer({ maxTiles: 1 });
    layer.prepareRender(camera(2000));
    const started = [...requests];

    hide(layer);
    changes.mockClear();
    for (const r of started) await r.settle(); // the download completes anyway
    await flush();
    expect(tileTextures(textures)).toHaveLength(0);
    expect(closed).toBe(started.length); // the decoded images are still released
    expect(changes).not.toHaveBeenCalled();
  });

  it('stops loader retries that are waiting to run', async () => {
    vi.useFakeTimers();
    const { layer } = makeLayer({ maxTiles: 1 });
    layer.prepareRender(camera(2000));
    const first = requests.length;
    for (const r of [...requests]) r.reply(500);
    await vi.advanceTimersByTimeAsync(0);
    expect(requests).toHaveLength(first); // the loader is now waiting to retry

    hide(layer);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(requests).toHaveLength(first);
  });

  it('stops the retry timer that waits after the loader gives up', async () => {
    vi.useFakeTimers();
    const { layer } = makeLayer({ maxTiles: 1 });
    layer.prepareRender(camera(2000));
    // Fail every request until the loader has used its retries and the store has set a cooldown.
    for (let round = 0; round < 6; round++) {
      for (const r of [...requests]) r.reply(500);
      await vi.advanceTimersByTimeAsync(1500);
    }
    const before = requests.length;

    hide(layer);
    await vi.advanceTimersByTimeAsync(120_000);
    expect(requests).toHaveLength(before);
  });

  it('keeps the textures that are ready and uses them again when shown', async () => {
    const { layer, textures } = makeLayer();
    layer.prepareRender(camera(2000));
    for (const r of [...requests]) await r.settle();
    await flush();
    const loaded = tileTextures(textures).length;
    const requested = requests.length;
    expect(loaded).toBeGreaterThan(0);

    hide(layer);
    expect(tileTextures(textures).filter((t) => t.destroyed)).toHaveLength(0);

    show(layer);
    layer.prepareRender(camera(2000));
    expect(requests).toHaveLength(requested); // everything it needs is still there
    const { pass, calls } = fakePass();
    layer.renderPass(camera(2000), pass);
    expect(calls.length).toBeGreaterThan(0);
  });

  it('resumes loading what is missing when shown, and asks for a frame', async () => {
    const { layer, changes } = makeLayer();
    layer.prepareRender(camera(2000));
    const started = requests.length;
    hide(layer);
    await flush(); // the aborted requests release their slots
    changes.mockClear();

    show(layer);
    expect(changes).toHaveBeenCalled(); // the map will render, and prepareRender will run
    layer.prepareRender(camera(2000));
    expect(requests.length).toBe(started * 2); // the cancelled tiles are requested again
  });

  it('does not suspend twice or touch a layer that was never hidden', () => {
    const { layer } = makeLayer();
    layer.prepareRender(camera(2000));
    const started = requests.length;
    layer.updateLayerRenderInfo({ opacity: 0.5 });
    show(layer); // already visible
    expect(layer.pendingTiles).toBe(started);
  });
});

describe('selecting the tiles of a layer', () => {
  const markBuffers = (buffers: Fake[]) => buffers.filter((b) => b.label?.startsWith('Tile mark'));

  /** A layer that has drawn its view once, before any image arrived, and the tiles of that view. */
  function drawnLayer() {
    const made = makeLayer();
    made.layer.prepareRender(camera(2000));
    const asked = requests.map((r) => r.url.replace('.png', '').split('/').slice(-3).map(Number) as [number, number, number]);
    const finest = Math.max(...asked.map(([z]) => z));
    const drawn: TileIndex[] = asked.filter(([z]) => z === finest).map(([z, x, y]) => ({ z, x, y }));
    made.changes.mockClear();
    const render = (view = camera(2000)) => {
      made.layer.prepareRender(view);
      const { pass, calls, marks } = fakePass();
      made.layer.renderPass(view, pass);
      return { calls, marks };
    };
    return { ...made, drawn, render };
  }

  it.each([
    [{}, 19], [{ pickZoom: 17 }, 17], [{ pickZoom: 0 }, 0], [{ source: { ...SOURCE, maxZoom: 28 } }, 28],
  ])('selects the tiles of the zoom it is given, or of the finest one: %j', (options, pickZoom) => {
    expect(makeLayer(options).layer.pickZoom).toBe(pickZoom);
  });

  it.each([-1, 26.5, 31, NaN, '19'])('rejects the pickZoom %s', (pickZoom) => {
    expect(() => makeLayer({ pickZoom })).toThrow('Tile pickZoom must be an integer from 0 to 30.');
  });

  it('builds and draws nothing for a layer without selected or hovered tiles', () => {
    const { buffers, render } = drawnLayer();
    expect(render().marks).toEqual([]);
    expect(markBuffers(buffers)).toEqual([]);
  });

  it('draws the selected and hovered tiles, also before their images arrive', () => {
    const { layer, changes, drawn, render } = drawnLayer();
    layer.toggleTile(drawn[0]!);
    expect(changes).toHaveBeenCalledOnce(); // the map draws another frame
    const { calls, marks } = render();
    expect(calls).toEqual([]);
    expect(marks).toEqual([{ buffer: 'Tile mark fill buffer', count: 1 }, { buffer: 'Tile mark outline buffer', count: 4 }]);

    layer.setHoveredTile(drawn[1]!);
    expect(changes).toHaveBeenCalledTimes(2);
    expect(render().marks).toEqual([{ buffer: 'Tile mark fill buffer', count: 2 }, { buffer: 'Tile mark outline buffer', count: 8 }]);

    layer.setHoveredTile(null);
    layer.setSelection([]);
    expect(changes).toHaveBeenCalledTimes(4);
    expect(render().marks).toEqual([]);
  });

  it('draws them over the images of the layer', async () => {
    const { layer, drawn, render } = drawnLayer();
    for (const r of [...requests]) await r.settle();
    await flush();
    layer.toggleTile(drawn[0]!);
    const { calls, marks } = render();
    expect(calls.length).toBeGreaterThan(0);
    expect(marks).toHaveLength(2);
  });

  it('builds the marks again only when the selection, the hover or the tiles in view change', () => {
    const { layer, writes, drawn, render } = drawnLayer();
    const uploads = () => writes.filter((w) => w.label === 'Tile mark fill buffer').length;
    for (const tile of drawn) layer.toggleTile(tile);
    for (let i = 0; i < 3; i++) render();
    expect(uploads()).toBe(1);
    for (let i = 0; i < 3; i++) render(camera(1000)); // closer, so the view draws finer tiles
    expect(uploads()).toBe(2);
    layer.setHoveredTile(layer.pickAt(camera(1000), 800, 500)!.tile);
    for (let i = 0; i < 3; i++) render(camera(1000));
    expect(uploads()).toBe(3);
  });

  it('keeps the marks while a tilted view lists the same tiles in another order', () => {
    const { layer, writes } = makeLayer({ maxTiles: 64 });
    const view = camera(2000, 1);
    layer.prepareRender(view);
    layer.toggleTile(layer.pickAt(view, 800, 500)!.tile);
    const inView = () => (layer as unknown as { _drawnTiles: TileIndex[] })._drawnTiles.map(({ z, x, y }) => `${z}/${x}/${y}`);
    let before: string[] = [];
    let builds = 0;
    let reordered = 0;
    for (let frame = 0; frame < 30; frame++) {
      layer.prepareRender(view);
      layer.renderPass(view, fakePass().pass);
      const now = inView();
      if ([...now].sort().join() !== [...before].sort().join()) builds++;
      else if (now.join() !== before.join()) reordered++;
      expect(writes.filter((w) => w.label === 'Tile mark fill buffer')).toHaveLength(builds);
      before = now;
      view.translate(0.002, 0.001);
      view.update();
    }
    expect(reordered).toBeGreaterThan(0);
  });

  it('validates XYZ addresses atomically and keeps hover separate', () => {
    const { layer } = makeLayer({ pickZoom: 3 });
    const zero = { z: 3, x: 0, y: 0 };
    const last = { z: 3, x: 7, y: 7 };
    layer.setSelection([zero, last, zero]);
    expect([...layer.selectedTiles.tiles()]).toEqual([zero, last]);
    for (const invalid of [{ ...last, x: 8 }, { ...last, y: -1 }, { ...last, z: 4 }, { ...last, x: 1.5 }]) {
      layer.setSelection([last, invalid]);
      expect(layer.selectedTiles.size).toBe(2);
    }
    layer.setTileHover([last]);
    layer.setSelection([]);
    expect(layer.selectedTiles.size).toBe(0);
    expect([...layer.hoveredTiles.tiles()]).toEqual([last]);
  });

  it('completes a partial block, toggles it off, and restores its snapshot', () => {
    const { layer } = makeLayer({ pickZoom: 4 });
    const block = { z: 3, x: 5, y: 2 };
    const outside = { z: 4, x: 8, y: 12 };
    layer.setSelection([{ z: 4, x: 11, y: 4 }, outside]);
    expect(layer.toggleTile(block)).toBe(true);
    const snapshot = layer.selectedTiles;
    expect(snapshot.size).toBe(5);
    expect([...snapshot.blocks()]).toEqual([block, outside]);
    expect(layer.toggleTile(block)).toBe(true);
    expect([...layer.selectedTiles.tiles()]).toEqual([outside]);
    expect(layer.toggleTile(outside)).toBe(true);
    expect(layer.selectedTiles.size).toBe(0);
    layer.setSelection(snapshot);
    expect([...layer.selectedTiles.blocks()]).toEqual([block, outside]);
    layer.setSelection([...snapshot.blocks()]);
    expect(layer.selectedTiles.size).toBe(5);
  });

  it('selects at most a million tiles, and says so instead of selecting more', () => {
    const { layer, changes } = makeLayer({ pickZoom: 19 });
    const tenAbove = { z: 9, x: 131, y: 190 };
    expect(layer.toggleTile(tenAbove)).toBe(true); // 1,048,576 tiles
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    warn.mockClear();
    changes.mockClear();

    expect(layer.toggleTile({ z: 19, x: 0, y: 0 })).toBe(false);
    expect(layer.toggleTile({ z: 8, x: 65, y: 95 })).toBe(false);
    const said = "Layer 'imagery': at most 1048576 tiles of zoom 19 can be selected or hovered at once, so nothing changed.";
    expect(warn.mock.calls).toEqual([[said], [said]]);
    // A hover shows what a pick would take, which is nothing here.
    expect(layer.setHoveredTile({ z: 19, x: 0, y: 0 })).toBe(false);
    expect(layer.setHoveredTile({ z: 8, x: 65, y: 95 })).toBe(false);
    expect([...layer.hoveredTiles.tiles()]).toEqual([]);
    expect(changes).not.toHaveBeenCalled();
    expect(layer.setHoveredTile({ z: 19, x: 131 * 1024, y: 190 * 1024 })).toBe(true); // selected, so a pick would drop it
    expect([...layer.hoveredTiles.tiles()]).toEqual([{ z: 19, x: 131 * 1024, y: 190 * 1024 }]);
    expect(warn).toHaveBeenCalledTimes(2);

    expect(layer.toggleTile(tenAbove)).toBe(true); // still selected whole, so it is dropped
    expect([...layer.selectedTiles.tiles()]).toEqual([]);
  });

  it('frees the marks with the layer', () => {
    const { layer, buffers, drawn, render } = drawnLayer();
    layer.toggleTile(drawn[0]!);
    render();
    expect(markBuffers(buffers).length).toBeGreaterThan(0);
    layer.destroy();
    expect(markBuffers(buffers).every((b) => b.destroyed)).toBe(true);
  });
});

describe('tile layers in the LayerManager', () => {
  it('keeps tile layers in load order by default', () => {
    const manager = new LayerManager();
    manager.initializeOrigin({ type: 'FeatureCollection', features: [{ type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: [1, 1] } }] });
    manager.addTileLayer({ id: 'a', typeLayer: 'tiles' }, { ...RENDER }, { source: SOURCE });
    manager.addTileLayer({ id: 'b', typeLayer: 'tiles' }, { ...RENDER }, { source: SOURCE });
    expect(manager.layers.map((l) => l.layerInfo.id)).toEqual(['a', 'b']);
  });

  it('refuses a duplicate id', () => {
    const manager = new LayerManager();
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(manager.addTileLayer({ id: 'a', typeLayer: 'tiles' }, { ...RENDER }, { source: SOURCE })).not.toBeNull();
    expect(manager.addTileLayer({ id: 'a', typeLayer: 'tiles' }, { ...RENDER }, { source: SOURCE })).toBeNull();
    expect(error).toHaveBeenCalled();
  });

  it('sorts a tile layer under layers loaded before it', () => {
    const manager = new LayerManager();
    manager.initializeOrigin({ type: 'FeatureCollection', features: [] });
    const tiles = manager.addTileLayer({ id: 'basemap', typeLayer: 'tiles' }, { ...RENDER }, { source: SOURCE })!;
    expect(manager.layers[0]).toBe(tiles);
    expect(manager.searchByLayerId('basemap')).toBe(tiles);
    manager.removeLayerById('basemap');
    expect(manager.layers).toHaveLength(0);
  });
});

describe('attribution of tile layers in the LayerManager', () => {
  const add = (manager: LayerManager, id: string, attribution: TileSource['attribution']) =>
    manager.addTileLayer({ id, typeLayer: 'tiles' }, { ...RENDER }, { source: { ...SOURCE, attribution } })!;

  it('credits each visible layer once, in layer order', () => {
    const manager = new LayerManager();
    add(manager, 'a', [{ text: '© OSM', url: 'https://www.openstreetmap.org/copyright' }, '© A']);
    add(manager, 'b', [{ text: '© OSM', url: 'https://www.openstreetmap.org/copyright' }, '© B']);
    expect(manager.visibleAttribution()).toEqual([
      { text: '© OSM', url: 'https://www.openstreetmap.org/copyright' },
      { text: '© A' },
      { text: '© B' },
    ]);
  });

  it('stops crediting a layer that is hidden or removed, and resumes when it is shown', () => {
    const manager = new LayerManager();
    const a = add(manager, 'a', '© A');
    add(manager, 'b', '© B');
    a.updateLayerRenderInfo({ isSkip: true });
    expect(manager.visibleAttribution()).toEqual([{ text: '© B' }]);
    a.updateLayerRenderInfo({ isSkip: false });
    expect(manager.visibleAttribution()).toEqual([{ text: '© A' }, { text: '© B' }]);
    manager.removeLayerById('b');
    expect(manager.visibleAttribution()).toEqual([{ text: '© A' }]);
    manager.removeLayerById('a');
    expect(manager.visibleAttribution()).toEqual([]);
  });

  it('keeps credits with the same text and different links apart', () => {
    const manager = new LayerManager();
    add(manager, 'a', { text: '© X', url: 'https://x.example/1' });
    add(manager, 'b', { text: '© X', url: 'https://x.example/2' });
    expect(manager.visibleAttribution()).toHaveLength(2);
  });
});

describe('tile integration validation and partial resources', () => {
  it.each([
    { crs: 'EPSG:9999' }, { maxCachedTiles: NaN }, { maxCachedTiles: Infinity },
    { maxCachedTiles: 0 }, { maxTiles: 1.5 }, { maxTiles: -1 }, { zoomBias: Infinity },
    { maxDistanceInHeights: 0 },
  ])('rejects invalid options before creating a pipeline: %o', options => {
    expect(() => makeLayer(options)).toThrow();
    expect(requests).toHaveLength(0);
  });

  it.each([NaN, -0.1, 1.1])('rejects invalid opacity %s', opacity => {
    expect(() => new TileLayer(INFO, { ...RENDER, opacity }, { source: SOURCE }, () => ORIGIN)).toThrow(/opacity/);
  });

  it('owns and releases allocations when pipeline setup fails halfway through', () => {
    vi.spyOn(ColorMap, 'getColorMap').mockReturnValue([0, 0, 0, 0]);
    const gpu = fakeRenderer();
    const layer = new TileLayer(INFO, RENDER, { source: SOURCE }, () => ORIGIN);
    vi.spyOn(gpu.renderer.device, 'createBindGroup').mockImplementation(() => { throw new Error('allocation failed'); });
    expect(() => layer.createPipeline(gpu.renderer)).toThrow('allocation failed');
    expect(gpu.buffers.length).toBeGreaterThan(0);
    layer.destroy();
    expect(gpu.buffers.every(buffer => buffer.destroyed)).toBe(true);
    expect(gpu.textures.every(texture => texture.destroyed)).toBe(true);
    layer.destroy();
  });
});

describe('tile renderer integration', () => {
  it('uses the offscreen target viewport instead of the main canvas backing store', () => {
    const { layer, renderer } = makeLayer({ maxTiles: 10000 });
    Object.defineProperties(renderer, { pixelWidth: { value: 1600 }, pixelHeight: { value: 1000 } });
    const view = new Camera();
    view.setOrthographicBounds(-4000, 4000, -2500, 2500);
    view.resize(1600, 1000);
    layer.prepareRender(view);
    const zoom = layer.stats.wantedZoom!;
    layer.prepareRender(view, [3200, 2000]);
    expect(layer.stats.wantedZoom).toBe(zoom + 1);
    expect(view.getViewportWidth()).toBe(1600);
    layer.destroy();
  });
  it('reads the renderer backing store instead of treating camera CSS dimensions as device pixels', () => {
    const { layer, renderer } = makeLayer({ maxTiles: 10000 });
    const view = camera(4000);
    layer.prepareRender(view);
    const zoom = layer.stats.wantedZoom!;
    Object.defineProperties(renderer, { pixelWidth: { value: 3200 }, pixelHeight: { value: 2000 } });
    layer.prepareRender(view);
    expect(layer.stats.wantedZoom).toBe(zoom + 1);
    expect(view.getViewportWidth()).toBe(1600);
    layer.destroy();
  });

  it('releases a texture when external image upload throws', async () => {
    const { layer, renderer, textures } = makeLayer();
    vi.spyOn(renderer.device.queue, 'copyExternalImageToTexture').mockImplementation(() => { throw new Error('upload failed'); });
    layer.prepareRender(camera(2000));
    await requests[0]!.settle();
    const allocated = textures.filter(texture => texture.label === 'Tile texture');
    expect(allocated.length).toBeGreaterThan(0);
    expect(allocated.every(texture => texture.destroyed)).toBe(true);
    layer.destroy();
  });
});

describe('TileLayer of bands', () => {
  const colorStyle = { band: 0, stops: [{ value: 0, color: { r: 255, g: 0, b: 0, alpha: 1 } }] };
  const bandSource = (loadBands: BandTileSource['loadBands']): BandTileSource => ({ attribution: 'Model', tileSize: 2, bandCount: 3, loadBands });
  const styleWrites = (writes: Array<{ label?: string; data: ArrayBufferView }>) => writes.filter(w => w.label === 'Raster color style');

  it('loads tiles by address, counts every band, and recolors without loading', async () => {
    const loadBands = vi.fn<BandTileSource['loadBands']>(async () => ({ width: 2, height: 2, bands: [1, 2, 3].map(v => new Float32Array(4).fill(v)) }));
    const { layer, writes, changes, buffers } = makeLayer({ source: bandSource(loadBands), colorStyle });
    layer.prepareRender(camera(2000));
    await flush();
    layer.prepareRender(camera(2000));
    expect(requests).toHaveLength(0);
    expect(loadBands.mock.calls[0]![0]).toEqual({ z: expect.any(Number), x: expect.any(Number), y: expect.any(Number) });
    const { readyTiles, cachedTextures, textureBytes } = layer.stats;
    expect(readyTiles).toBeGreaterThan(0);
    expect(textureBytes).toBe(cachedTextures * 2 * 2 * 3 * 4);

    const loads = loadBands.mock.calls.length;
    changes.mockClear();
    layer.setColorStyle({ ...colorStyle, band: 2 });
    expect(changes).toHaveBeenCalled();
    expect(styleWrites(writes)).toHaveLength(2);
    layer.prepareRender(camera(2000));
    await flush();
    expect(loadBands).toHaveBeenCalledTimes(loads);
    layer.destroy();
    expect(buffers.find(b => b.label === 'Raster color style')!.destroyed).toBe(true);
  });

  it('keeps tiles without data, so they are not requested again', async () => {
    const loadBands = vi.fn(async () => null);
    const { layer } = makeLayer({ source: bandSource(loadBands), colorStyle });
    layer.prepareRender(camera(2000));
    await flush();
    const loads = loadBands.mock.calls.length;
    layer.prepareRender(camera(2000));
    await flush();
    expect(layer.stats.readyTiles).toBeGreaterThan(0);
    expect(loadBands).toHaveBeenCalledTimes(loads);
  });

  it.each([1, 12, 49])('budgets visible and ancestor textures for %i bands', async bandCount => {
    const bytes = 2 * 2 * 4 * bandCount;
    const source = { ...bandSource(async () => ({
      width: 2, height: 2, bands: Array.from({ length: bandCount }, () => new Float32Array(4)),
    })), bandCount };
    const origin = [...ORIGIN];
    const { layer, textures } = makeLayer({ source, colorStyle, origin, maxCacheBytes: 3 * bytes, maxTiles: 12 });
    for (const height of [2000, 8000, 1000, 5000]) {
      origin[0] += 300000;
      layer.prepareRender(camera(height));
      await flush();
      expect(layer.stats.idle).toBe(false);
      layer.prepareRender(camera(height));
      const stats = layer.stats;
      expect(stats.idle).toBe(true);
      expect(stats.readyTiles).toBeGreaterThan(0);
      expect(stats.selectedTiles).toBeLessThanOrEqual(3);
      expect(stats.textureBytes).toBeLessThanOrEqual(3 * bytes);
      expect(textures.filter(t => t.label === 'Tile band texture' && !t.destroyed).length).toBeLessThanOrEqual(3);
    }
    expect(layer.stats.evictions).toBeGreaterThan(0);
    layer.destroy();
    expect(textures.every(t => t.destroyed)).toBe(true);
  });

  it('rejects invalid capacity, unknown counts and unsupported array depths before requesting data', () => {
    const loadBands = vi.fn(async () => null);
    const source = bandSource(loadBands);
    expect(() => makeLayer({ source, colorStyle, maxCacheBytes: 47 })).toThrow(/maxCacheBytes/);
    expect(() => makeLayer({ source: { ...source, bandCount: undefined }, colorStyle })).toThrow(/bandCount/);
    expect(() => makeLayer({ source: { ...source, bandCount: 257 }, colorStyle })).toThrow(/WebGPU/);
    expect(loadBands).not.toHaveBeenCalled();
  });

  it('rejects an unexpected tile shape before any textures are allocated', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const source = bandSource(async () => ({ width: 3, height: 2, bands: [new Float32Array(6)] }));
    const { layer, textures } = makeLayer({ source, colorStyle, maxCacheBytes: 48 });
    try {
      layer.prepareRender(camera(2000));
      await flush();
      layer.prepareRender(camera(2000));
      expect(warn).toHaveBeenCalled();
      expect(textures.some(t => t.label === 'Tile band texture')).toBe(false);
      expect(layer.stats).toMatchObject({ requests: 1, waitingRetries: 0, textureBytes: 0, missingTiles: 1 });
    } finally {
      warn.mockRestore();
      layer.destroy();
    }
  });

  it('does not upload when an obsolete request completes after cancellation', async () => {
    let release!: () => void;
    const pending = new Promise<void>(resolve => { release = resolve; });
    const source = bandSource(async () => {
      await pending;
      return { width: 2, height: 2, bands: [1, 2, 3].map(() => new Float32Array(4)) };
    });
    const { layer, textures } = makeLayer({ source, colorStyle });
    layer.prepareRender(camera(2000));
    expect(layer.stats.activeRequests).toBeGreaterThan(0);
    layer.updateLayerRenderInfo({ isSkip: true });
    release();
    await flush();
    expect(textures.some(t => t.label === 'Tile band texture')).toBe(false);
    layer.destroy();
  });

  it('releases failed allocations and never caches or retries an invalid GPU texture', async () => {
    const source = bandSource(async () => ({ width: 2, height: 2, bands: [1, 2, 3].map(() => new Float32Array(4)) }));
    const { layer, textures, renderer } = makeLayer({ source, colorStyle, maxCacheBytes: 48 });
    const device = renderer.device;
    vi.mocked(device.popErrorScope).mockResolvedValueOnce(null).mockResolvedValueOnce({ message: 'allocation failed' });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    layer.prepareRender(camera(2000));
    await flush();
    layer.prepareRender(camera(2000));
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
    expect(device.popErrorScope).toHaveBeenCalledTimes(2);
    expect(textures.find(t => t.label === 'Tile band texture')?.destroyed).toBe(true);
    expect(layer.stats).toMatchObject({ textureBytes: 0, readyTiles: 0, waitingRetries: 0, requests: 1 });
    layer.destroy();
  });

  it('requires an explicit continuous domain and leaves the previous style intact on failure', () => {
    const { layer, writes } = makeLayer({ source: bandSource(async () => null), colorStyle });
    expect(() => layer.setColorMap({
      interpolator: ColorMapInterpolator.SEQ_REDS, domainSpec: { type: ColorMapDomainStrategy.MIN_MAX },
    })).toThrow(/USER/);
    expect(() => layer.setColorMap({
      interpolator: ColorMapInterpolator.CAT_SET1, domainSpec: { type: ColorMapDomainStrategy.USER, params: [1, 2] },
    })).toThrow(/continuous/);
    expect(styleWrites(writes)).toHaveLength(1);
    layer.setColorMap({ interpolator: ColorMapInterpolator.DIV_RED_BLUE,
      domainSpec: { type: ColorMapDomainStrategy.USER, params: [100, 30, 0] } });
    expect(layer.layerRenderInfo.colormap.computedDomain).toEqual([100, 30, 0]);
    expect(layer.supportsColorMap).toBe(true);
    layer.destroy();
  });

  it('allows deferred styling only on numeric sources', () => {
    const source = bandSource(async () => null);
    const { layer } = makeLayer({ source });
    layer.setBand(1);
    layer.setColorStyle(colorStyle);
    layer.destroy();
    expect(() => makeLayer({ colorStyle })).toThrow(/colorStyle/);
    expect(() => makeLayer().layer.setColorStyle(colorStyle)).toThrow(/not bands/);
  });

  it.each([
    { band: -1 }, { band: 0.5 }, { band: 3 }, { band: 2 ** 32 }, { stops: [] }, { interpolation: 'cubic' },
    { stops: [1, 1].map(value => ({ ...colorStyle.stops[0]!, value })) },
    { stops: [{ ...colorStyle.stops[0]!, value: NaN }] },
    { stops: Array.from({ length: 33 }, (_, value) => ({ ...colorStyle.stops[0]!, value })) },
  ])('rejects style %#', change => {
    const { layer, writes } = makeLayer({ source: bandSource(async () => null), colorStyle });
    expect(() => layer.setColorStyle({ ...colorStyle, ...change } as RasterColorStyle)).toThrow(/Raster color/);
    expect(styleWrites(writes)).toHaveLength(1);
  });
});
