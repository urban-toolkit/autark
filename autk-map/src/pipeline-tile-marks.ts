/// <reference types="@webgpu/types" />

/**
 * @module PipelineTileMarks
 * WebGPU pipeline that draws the selected and hovered tiles of a tile layer.
 *
 * Fills and outlines are instances of one quad, uploaded only when the marks
 * change. The vertex shader widens an outline on the screen, so it keeps its
 * width in CSS pixels at every distance. The colors are the map's highlight and
 * hover colors, and the look is the one Autark gives its selected areas.
 */

import fillVertexSource from './shaders/tile-mark-fill.vert.wgsl';
import outlineVertexSource from './shaders/tile-mark-outline.vert.wgsl';
import fragmentSource from './shaders/tile-mark.frag.wgsl';

import { Pipeline } from './pipeline';
import type { Layer } from './layer';
import { FILL_NUMBERS, OUTLINE_NUMBERS } from './tile-marks';
import type { TileMarks } from './tile-marks';

import { Camera, nextPowerOfTwo } from '@urban-toolkit/autk-core';

/** Width of an outline in CSS pixels. */
const OUTLINE_WIDTH = 2.5;

/** Instances the buffers hold at first. */
const INITIAL_INSTANCES = 64;

/** A vertex buffer that grows with the instances it holds. */
interface InstanceBuffer {
    buffer: GPUBuffer | null;
    capacity: number;
    count: number;
}

/** Draws {@link TileMarks}. */
export class PipelineTileMarks extends Pipeline {
    private _fillPipeline!: GPURenderPipeline;
    private _outlinePipeline!: GPURenderPipeline;
    private _strokeBuffer: GPUBuffer | null = null;
    private _strokeBindGroupLayout!: GPUBindGroupLayout;
    private _strokeBindGroup!: GPUBindGroup;

    private readonly _fills: InstanceBuffer = { buffer: null, capacity: 0, count: 0 };
    private readonly _outlines: InstanceBuffer = { buffer: null, capacity: 0, count: 0 };

    /**
     * Builds shaders, uniform bind groups and the render pipelines.
     *
     * @param layer - Layer whose render state seeds the uniforms.
     */
    build(layer: Layer): void {
        this.createColorUniformBindGroup();
        this.createCameraUniformBindGroup();
        this.createStrokeBindGroup();
        this.createPipelines();
        this.updateColorUniforms(layer);
    }

    /** No fixed geometry: buffers are sized by {@link setMarks}. */
    createVertexBuffers(): void {}

    /** Geometry is uploaded by {@link setMarks}. */
    updateVertexBuffers(): void {}

    /** Required by the base class; marks are drawn with {@link renderMarks}. */
    renderPass(): void {}

    /**
     * Uploads the marks the next frames draw.
     *
     * @param marks - Quads and outline segments.
     */
    setMarks(marks: TileMarks): void {
        this.upload(this._fills, 'Tile mark fill buffer', marks.fills, FILL_NUMBERS);
        this.upload(this._outlines, 'Tile mark outline buffer', marks.outlines, OUTLINE_NUMBERS);
    }

    /**
     * Draws the marks: every fill, then every outline.
     *
     * @param camera - Camera for this pass.
     * @param passEncoder - Open render pass.
     */
    renderMarks(camera: Camera, passEncoder: GPURenderPassEncoder): void {
        if (this._fills.count === 0) return;
        this.updateCameraUniforms(camera);
        this._renderer.device.queue.writeBuffer(this._strokeBuffer!, 0,
            new Float32Array([this._renderer.cssWidth, this._renderer.cssHeight, OUTLINE_WIDTH, 0]));

        passEncoder.setBindGroup(0, this._renderInfoBindGroup);
        passEncoder.setBindGroup(1, this._cameraBindGroup);
        passEncoder.setBindGroup(2, this._strokeBindGroup);
        for (const [pipeline, { buffer, count }] of [[this._fillPipeline, this._fills], [this._outlinePipeline, this._outlines]] as const) {
            if (!buffer || count === 0) continue;
            passEncoder.setPipeline(pipeline);
            passEncoder.setVertexBuffer(0, buffer);
            passEncoder.draw(4, count);
        }
    }

    override destroy(): void {
        this._fills.buffer?.destroy();
        this._outlines.buffer?.destroy();
        this._strokeBuffer?.destroy();
        this._fills.buffer = this._outlines.buffer = this._strokeBuffer = null;
        super.destroy();
    }

    private upload(target: InstanceBuffer, label: string, data: Float32Array, numbersPerInstance: number): void {
        const device = this._renderer.device;
        target.count = data.length / numbersPerInstance;
        if (target.count === 0) return;
        if (!target.buffer || target.count > target.capacity) {
            target.buffer?.destroy();
            target.capacity = Math.max(INITIAL_INSTANCES, nextPowerOfTwo(target.count));
            target.buffer = device.createBuffer({
                label,
                size: target.capacity * numbersPerInstance * 4,
                usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST,
            });
        }
        device.queue.writeBuffer(target.buffer, 0, data as Float32Array<ArrayBuffer>);
    }

    private createStrokeBindGroup(): void {
        const device = this._renderer.device;
        this._strokeBuffer = device.createBuffer({
            label: 'Tile mark stroke buffer',
            size: 4 * 4,
            usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
        });
        this._strokeBindGroupLayout = device.createBindGroupLayout({
            label: 'Tile mark stroke layout',
            entries: [{ binding: 0, visibility: GPUShaderStage.VERTEX, buffer: {} }],
        });
        this._strokeBindGroup = device.createBindGroup({
            label: 'Tile mark stroke',
            layout: this._strokeBindGroupLayout,
            entries: [{ binding: 0, resource: { buffer: this._strokeBuffer } }],
        });
    }

    private createPipelines(): void {
        const device = this._renderer.device;
        const layout = device.createPipelineLayout({
            bindGroupLayouts: [this._renderInfoBindGroupLayout, this._cameraBindGroupLayout, this._strokeBindGroupLayout],
        });
        const blend: GPUBlendComponent = { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' };
        const fragment: GPUFragmentState = {
            module: device.createShaderModule({ code: fragmentSource }),
            entryPoint: 'main',
            targets: [{ format: this._renderer.canvasFormat, blend: { color: blend, alpha: blend } }],
        };
        const create = (label: string, code: string, numbersPerInstance: number, attributes: GPUVertexAttribute[]): GPURenderPipeline =>
            device.createRenderPipeline({
                label,
                layout,
                vertex: {
                    module: device.createShaderModule({ code }),
                    entryPoint: 'main',
                    buffers: [{ attributes, arrayStride: numbersPerInstance * 4, stepMode: 'instance' }],
                },
                fragment,
                primitive: { cullMode: 'none', topology: 'triangle-strip' },
                depthStencil: { depthWriteEnabled: false, depthCompare: 'always', format: 'depth32float' },
                multisample: { count: this._renderer.sampleCount },
            });
        this._fillPipeline = create('Pipeline Tile Mark Fills', fillVertexSource, FILL_NUMBERS, [
            { shaderLocation: 0, offset: 0, format: 'float32x4' },
            { shaderLocation: 1, offset: 16, format: 'float32x4' },
            { shaderLocation: 2, offset: 32, format: 'float32' },
        ]);
        this._outlinePipeline = create('Pipeline Tile Mark Outlines', outlineVertexSource, OUTLINE_NUMBERS, [
            { shaderLocation: 0, offset: 0, format: 'float32x4' },
            { shaderLocation: 1, offset: 16, format: 'float32x3' },
        ]);
    }
}
