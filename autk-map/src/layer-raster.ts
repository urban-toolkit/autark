/**
 * @module RasterLayer
 * Raster-backed map layer rendering.
 *
 * This module defines the `RasterLayer` class, which stores triangulated raster
 * surface geometry, raster texture payloads, and the WebGPU pipeline state used
 * to render them. It is responsible for loading raster geometry and component
 * metadata, converting scalar rasters into RGBA texture data using the active
 * color-map and transfer-function configuration, and synchronizing those data
 * updates with the raster rendering pipeline.
 */

import { 
    LayerInfo,
    LayerRenderInfo,
    LayerData,
} from "./types-layers";

import {
    Camera,
    LayerGeometry,
    LayerComponent,
    ColorMap,
    ColorMapDomainStrategy,
    DEFAULT_TRANSFER_FUNCTION,
    buildTransferContext,
    computeAlphaByte,
} from '@urban-toolkit/autk-core';

import type { 
    ColorMapConfig,
    ResolvedDomain,
    TransferFunction,
    RequiredTransferFunction
} from '@urban-toolkit/autk-core';

import { Layer } from "./layer";

import { Renderer } from "./renderer";

import { Pipeline } from "./pipeline";

import { PipelineTriangleRaster } from "./pipeline-triangle-raster";
import { decodeRgbCategories, type RasterRgbValues } from './raster-rgb';

/** The most distinct values a raster is colored by: every value a 16-bit band can hold. */
const MAX_DISTINCT_VALUES = 2 ** 16;

/**
 * Collects the values of a raster, each once, in first-seen order and without NoData.
 *
 * A raster of bytes has at most 256 of them, however many cells it has.
 *
 * @param raster Flattened scalar raster values.
 * @returns The distinct values, or `null` when there are more than a 16-bit band can hold.
 */
function distinctValues(raster: Float32Array): number[] | null {
    const values = new Set<number>();
    let previous = NaN;
    for (let i = 0; i < raster.length; i++) {
        const value = raster[i];
        if (value === previous || isNaN(value)) continue;
        previous = value;
        values.add(value);
        if (values.size > MAX_DISTINCT_VALUES) return null;
    }
    return [...values];
}

/**
 * Opacity depends only on the extremes. Prefer values inside the domain and
 * fall back to the full range if none qualify, without copying a continuous grid.
 */
function transferRange(values: Float32Array | number[], domain: readonly number[] | null): number[] {
    const low = domain ? domain[0] : -Infinity;
    const high = domain ? domain[domain.length - 1] : Infinity;
    let min = Infinity, max = -Infinity;
    let insideMin = Infinity, insideMax = -Infinity;
    for (let i = 0; i < values.length; i++) {
        const value = values[i];
        if (isNaN(value)) continue;
        min = Math.min(min, value);
        max = Math.max(max, value);
        if (value >= low && value <= high) {
            insideMin = Math.min(insideMin, value);
            insideMax = Math.max(insideMax, value);
        }
    }
    if (insideMin <= insideMax) return [insideMin, insideMax];
    return min <= max ? [min, max] : [];
}

/**
 * Raster layer implementation backed by triangulated geometry and texture data.
 *
 * `RasterLayer` extends the generic layer lifecycle with raster-specific data
 * loading and rendering behavior. It stores flattened 2D triangle geometry,
 * cumulative component metadata, raster resolution, and both scalar and RGBA
 * raster payloads. Scalar rasters are colorized with the active colormap
 * configuration and transfer function when their RGBA payload is first read
 * after a load, which is when the raster pipeline uploads it.
 */
export class RasterLayer extends Layer {
    /** Triangle vertex positions. */
    protected _position!: Float32Array;

    /** Triangle index buffer. */
    protected _indices!: Uint32Array;

    /** Texture coordinates aligned with raster vertices. */
    protected _texCoord!: Float32Array;

    /** Cumulative per-feature component metadata. */
    protected _components: LayerComponent[] = [];

    /** Raster width in pixels. */
    protected _rasterResX!: number;

    /** Raster height in pixels. */
    protected _rasterResY!: number;

    /** Cached RGBA pixels. Undefined while a scalar band awaits coloring. */
    private _rasterData: Float32Array | undefined = new Float32Array(0);

    /** Canonical scalar raster payload used for domain recomputation. */
    protected _rasterValues: Float32Array = new Float32Array(0);

    /** Optional lookup from an imported RGB category ID to its original category name. */
    private _categoryNames?: readonly string[];

    setCategoryNames(names: readonly string[] | undefined): void {
        this._categoryNames = names?.slice();
    }

    resolveColorDomain(values: Float32Array, config: ColorMapConfig): ResolvedDomain {
        const names = this._categoryNames;
        if (!names || !ColorMap.isCategorical(config.interpolator ?? config)) {
            // Repeated values change percentiles only, and a user domain reads no values.
            const distinct = config.domainSpec.type === ColorMapDomainStrategy.MIN_MAX ? distinctValues(values) : null;
            return ColorMap.resolveDomainFromData(distinct ?? values, config);
        }
        const observed = new Set<string>();
        for (const code of values) {
            const name = names[code];
            if (name !== undefined) observed.add(name);
        }
        return ColorMap.resolveDomainFromData([...observed], config);
    }

    /** RGB pixels bypass scalar color mapping and its legend. */
    private _rasterMode: 'scalar' | 'rgb' = 'scalar';
    private _rgbSource?: RasterRgbValues;

    /** Decodes the current RGB source without changing the layer on failure. */
    decodeRgbSource(config: ColorMapConfig): ReturnType<typeof decodeRgbCategories> {
        if (!this._rgbSource) throw new Error('Decoding an RGB raster requires the original three source bands.');
        return decodeRgbCategories(this._rgbSource, config);
    }
    /** Scalar legend preference saved while displaying an RGB image. */
    private _scalarColorMapEnabled = false;

    get rasterMode(): 'scalar' | 'rgb' { return this._rasterMode; }

    /** Categorical pixels must not be interpolated with neighboring class colors. */
    get isCategoricalRaster(): boolean {
        const { config } = this._layerRenderInfo.colormap;
        return this._rasterMode === 'scalar' && ColorMap.isCategorical(config.interpolator ?? config);
    }

    override get supportsColorMap(): boolean { return this._rasterMode !== 'rgb'; }

    /** Opacity transfer-function configuration used while rebuilding raster RGBA data. */
    protected _transferFunction: RequiredTransferFunction = { ...DEFAULT_TRANSFER_FUNCTION };

    /** WebGPU pipeline used to render the raster layer. */
    protected _pipeline!: Pipeline;

    /**
     * Creates a raster layer from precomputed layer metadata and raster payloads.
     *
     * The constructor delegates all geometry, component, and raster loading to
     * `loadLayerData`, which initializes the resolution and captures the
     * scalar values used to generate texture data on demand.
     *
     * @param layerInfo Static layer identity and ordering information.
     * @param layerRenderInfo Render-state configuration, including colormap settings.
     * @param layerData Geometry, component metadata, raster resolution, and raster values.
     */
    constructor(layerInfo: LayerInfo, layerRenderInfo: LayerRenderInfo, layerData: LayerData) {
        super(layerInfo, layerRenderInfo);

        this.loadLayerData(layerData);
    }

    /** Triangle vertex positions. */
    get position(): Float32Array {
        return this._position;
    }

    /** Triangle index buffer. */
    get indices(): Uint32Array {
        return this._indices;
    }

    /** Texture coordinates aligned with raster vertices. */
    get texCoord(): Float32Array {
        return this._texCoord;
    }

    /** Cumulative per-feature component metadata. */
    get components(): LayerComponent[] {
        return this._components;
    }

    /** Raster width in pixels. */
    get rasterResX(): number {
        return this._rasterResX;
    }

    /** Raster height in pixels. */
    get rasterResY(): number {
        return this._rasterResY;
    }

    /** RGBA raster payload consumed by the GPU pipeline. Loaded scalar values are colorized when it is first read. */
    get rasterData(): Float32Array {
        return this._rasterData ??= this.colorizeValues();
    }

    /** Layer-owned scalar samples for palette changes. Empty while displaying RGB pixels. */
    get rasterValues(): Float32Array {
        return this._rasterValues;
    }

    /**
     * Updates the transfer-function configuration used to map scalar values to opacity.
     *
     * The provided values are merged into the existing transfer-function state.
     * This only updates the stored configuration; callers must reload raster
     * values separately if they need the RGBA raster payload to be rebuilt.
     *
     * @param config Partial transfer-function override to apply.
     * @returns Nothing. The transfer-function configuration is updated in place.
     */
    setTransferFunction(config: TransferFunction): void {
        this._transferFunction = {
            ...this._transferFunction,
            ...config,
        };
    }

    /**
     * Loads geometry, components, raster resolution, and raster payloads.
     *
     * Geometry and component metadata are always loaded. Raster resolution is
     * updated only when both `rasterResX` and `rasterResY` are present. Raster
     * values are loaded only when a non-empty raster payload is provided.
     *
     * @param layerData Layer data bundle for the raster layer.
     * @returns Nothing. The layer's CPU-side geometry and raster state are replaced.
     */
    loadLayerData(layerData: LayerData): void {
        this.loadGeometry(layerData.geometry);
        this.loadComponent(layerData.components);

        if (layerData.rasterResX !== undefined && layerData.rasterResY !== undefined) {
            this._rasterResX = layerData.rasterResX;
            this._rasterResY = layerData.rasterResY;
        }

        if (layerData.raster && layerData.raster.length) {
            this.loadRaster(layerData.raster);
        }
    }

    /**
     * Flattens raster geometry chunks into contiguous position, index, and UV buffers.
     *
     * Indices from each geometry chunk are rebased to the cumulative vertex
     * count so the merged buffers can be rendered as a single indexed mesh.
     * Raster geometry is expected to remain 2D, with one texture-coordinate pair
     * for each vertex.
     *
     * @param layerGeometry Geometry chunks to merge into layer-local buffers.
     * @returns Nothing. The layer geometry buffers are rebuilt in memory.
     */
    loadGeometry(layerGeometry: LayerGeometry[]): void {
        let totalVerts = 0;
        let totalIndices = 0;
        let totalTexCoords = 0;

        for (const g of layerGeometry) {
            totalVerts += g.position.length;
            totalIndices += (g.indices?.length ?? 0);
            totalTexCoords += (g.texCoord?.length ?? 0);
        }

        const position = new Float32Array(totalVerts);
        const indices = new Uint32Array(totalIndices);
        const texCoord = new Float32Array(totalTexCoords);

        let vOffset = 0;
        let iOffset = 0;
        let tOffset = 0;
        let vertexCount = 0;

        for (let id = 0; id < layerGeometry.length; id++) {
            const g = layerGeometry[id];
            
            position.set(g.position, vOffset);

            if (g.indices) {
                for (let i = 0; i < g.indices.length; i++) {
                    indices[iOffset + i] = g.indices[i] + vertexCount;
                }
                iOffset += g.indices.length;
            }

            if (g.texCoord) {
                texCoord.set(g.texCoord, tOffset);
                tOffset += g.texCoord.length;
            }

            vOffset += g.position.length;
            vertexCount += g.position.length / 2; // Raster is always 2D
        }

        // Raster triangles are expected to be 2D vertices and 2D UV pairs.
        console.assert(position.length % 2 === 0, 'Raster geometry position length must be a multiple of 2.');
        console.assert(texCoord.length % 2 === 0, 'Raster geometry texCoord length must be a multiple of 2.');
        console.assert(position.length === texCoord.length, 'Raster geometry and texCoord arrays should have matching lengths.');
        
        this._position = position;
        this._indices = indices;
        this._texCoord = texCoord;
    }

    /**
     * Builds cumulative component metadata for the merged raster geometry.
     *
     * Each stored component keeps running totals for points and triangles so
     * downstream consumers can address the flattened geometry by feature.
     * Feature index and feature id metadata are preserved from the source
     * components.
     *
     * @param layerComponents Per-feature component metadata to accumulate.
     * @returns Nothing. The component list is rebuilt from the provided data.
     */
    loadComponent(layerComponents: LayerComponent[]): void {
        this._components = [];

        const accum = { nPoints: 0, nTriangles: 0 };
        for (let cId = 0; cId < layerComponents.length; cId++) {
            const comp = layerComponents[cId];

            accum.nPoints += comp.nPoints;
            accum.nTriangles += comp.nTriangles;

            this._components.push({
                nPoints: accum.nPoints,
                nTriangles: accum.nTriangles,
                autkId: comp.autkId,
                featureId: comp.featureId,
            });
        }
    }

    /**
     * Loads raster values.
     *
     * If the input length matches `rasterResX * rasterResY * 4`, the values are
     * treated as a precomputed RGBA raster and copied directly. Otherwise the
     * the layer takes a snapshot of the scalar band. Its RGBA payload is rebuilt when
     * `rasterData` is next read, so a raster that gets a new colormap before it
     * is drawn is colorized once.
     *
     * @param rasterValues Flattened scalar or RGBA raster values.
     * @returns Nothing. The stored raster values are updated when input is non-empty.
     */
    loadRaster(rasterValues: Float32Array): void {
        if (!rasterValues || rasterValues.length === 0) {
            return;
        }

        if (rasterValues.length === this._rasterResX * this._rasterResY * 4) {
            this.loadRgbRaster(rasterValues);
            return;
        }
        const wasRgb = this._rasterMode === 'rgb';
        this._rasterMode = 'scalar';
        this._rgbSource = undefined;
        // Only palette changes pass the layer's own snapshot back to us.
        if (rasterValues !== this._rasterValues) this._rasterValues = rasterValues.slice();
        this._rasterData = undefined;
        if (wasRgb) this.updateLayerRenderInfo({ isColorMap: this._scalarColorMapEnabled });
    }

    /**
     * Colorizes the loaded scalar values.
     *
     * Each cell takes its color from the active colormap and its opacity from
     * the current transfer function. Categorical cells use the palette in domain
     * order and are opaque before layer opacity. NoData and cells outside a
     * categorical domain are transparent.
     *
     * When a numeric computed colormap domain is available, transfer-function
     * statistics are derived from values inside that domain. If no valid scalar
     * values remain, every cell is transparent black.
     *
     * @returns The RGBA payload, four channels per cell.
     */
    private colorizeValues(): Float32Array {
        const rasterValues = this._rasterValues;
        const rasterData = new Float32Array(this._rasterResX * this._rasterResY * 4);

        const { config, computedDomain } = this._layerRenderInfo.colormap;
        if (this.isCategoricalRaster) {
            const domain = (typeof computedDomain?.[0] === 'string'
                ? computedDomain
                : this.resolveColorDomain(rasterValues, config)) as string[];
            const palette = ColorMap.getColorArray(config.interpolator ?? config, domain.length, domain);
            const indexByName = this._categoryNames && new Map(this._categoryNames.map((name, index) => [name, index]));
            const colorByCode = new Map<number, (typeof palette)[number]>();
            domain.forEach((label, index) => {
                const code = indexByName ? indexByName.get(label) : Number(label);
                if (code !== undefined && Number.isFinite(code) && (indexByName || String(code) === label) && !colorByCode.has(code)) {
                    colorByCode.set(code, palette[index]);
                }
            });
            for (let i = 0; i < rasterValues.length; i++) {
                const color = colorByCode.get(rasterValues[i]);
                if (!color) continue;
                const offset = i * 4;
                rasterData[offset] = color.r;
                rasterData[offset + 1] = color.g;
                rasterData[offset + 2] = color.b;
                rasterData[offset + 3] = 255;
            }
            return rasterData;
        }

        const distinct = distinctValues(rasterValues);
        const numericDomain = (
            Array.isArray(computedDomain)
            && computedDomain.length > 0
            && computedDomain.every(v => typeof v === 'number')
        )
            ? computedDomain as [number, number] | [number, number, number]
            : null;

        const transferContext = buildTransferContext(
            transferRange(distinct ?? rasterValues, numericDomain),
            this._transferFunction,
        );

        if (transferContext.validCount === 0) {
            return rasterData;
        }

        const effectiveDomain = numericDomain ?? [transferContext.min, transferContext.max] as [number, number];

        // One color function for the whole raster: getColor builds a d3 scale
        // and parses a color string on every call, which kept the main
        // thread busy for seconds on a large raster.
        const colorOf = ColorMap.getColorFunction(
            config.interpolator ?? config,
            effectiveDomain,
        );

        const rgbaOf = (value: number): [number, number, number, number] => {
            const color = colorOf(value);
            return [color.r, color.g, color.b, computeAlphaByte(value, transferContext)];
        };
        const rgbaByValue = distinct && new Map(distinct.map((value) => [value, rgbaOf(value)]));

        for (let i = 0; i < rasterValues.length; i++) {
            const d = rasterValues[i];
            const offset = i * 4;
            if (isNaN(d)) continue;

            const rgba = rgbaByValue?.get(d) ?? rgbaOf(d);
            rasterData[offset] = rgba[0];
            rasterData[offset + 1] = rgba[1];
            rasterData[offset + 2] = rgba[2];
            rasterData[offset + 3] = rgba[3];
        }

        return rasterData;
    }

    /** Loads a complete RGBA image explicitly, without interpreting its channels as scalar measurements. */
    loadRgbRaster(rgba: Float32Array, source?: RasterRgbValues): void {
        const expected = this._rasterResX * this._rasterResY * 4;
        if (rgba.length !== expected || expected <= 0) {
            throw new Error(`RGB raster requires ${expected} RGBA values for ${this._rasterResX}x${this._rasterResY} pixels (got ${rgba.length}).`);
        }
        const pixels = rgba.slice();
        if (this._rasterMode !== 'rgb') this._scalarColorMapEnabled = this._layerRenderInfo.isColorMap ?? false;
        this._rasterMode = 'rgb';
        this._rgbSource = source;
        this._categoryNames = undefined;
        this._rasterValues = new Float32Array(0);
        this._rasterData = pixels;
        this.updateLayerRenderInfo({
            isColorMap: false,
            colormap: { ...this._layerRenderInfo.colormap, computedDomain: undefined, computedLabels: undefined },
        });
    }

    /**
     * Creates the raster rendering pipeline for this layer.
     *
     * The pipeline is instantiated as `PipelineTriangleRaster` and built against
     * the layer's current geometry and raster state.
     *
     * @param renderer Renderer that owns the GPU device and shared resources.
     * @returns Nothing. The layer becomes ready for raster draw calls.
     */
    createPipeline(renderer: Renderer): void {
        this._pipeline = new PipelineTriangleRaster(renderer);
        this._pipeline.build(this);
    }

    /**
     * Renders the raster layer during the current render pass.
     *
     * Dirty geometry or raster data trigger raster vertex-buffer and uniform
     * updates before drawing. Dirty render-info state triggers a color-uniform
     * update before delegating the draw to the underlying pipeline.
     *
     * @param camera Active camera used to populate view-dependent uniforms.
     * @param passEncoder Render-pass encoder receiving the draw commands.
     * @returns Nothing. The layer uploads pending state changes and issues its draw call.
     */
    renderPass(camera: Camera, passEncoder: GPURenderPassEncoder): void {
        if (this._dataIsDirty) {
            const rasterPipeline = this._pipeline as PipelineTriangleRaster;
            rasterPipeline.updateVertexBuffers(this);
            rasterPipeline.updateRasterUniforms(this);
            this._dataIsDirty = false;
        }

        if (this._renderInfoIsDirty) {
            this._pipeline.updateColorUniforms(this);
            this._renderInfoIsDirty = false;
        }

        this._pipeline.renderPass(camera, passEncoder);
    }

    /**
     * Releases GPU resources owned by the raster pipeline.
     *
     * @returns Nothing. Any pipeline resources currently allocated for this layer are destroyed.
     */
    override destroy(): void {
        this._pipeline?.destroy();
    }
}
