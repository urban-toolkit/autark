/**
 * @module Mipmaps
 * Smaller copies of a color texture, each half the size of the one before.
 *
 * A sampler with a linear `mipmapFilter` reads them where the texture shows smaller than it is, so what is thinner
 * than a pixel of the screen fades instead of vanishing between two samples.
 */

import shader from './shaders/mipmap.wgsl';

/** Fills the smaller copies of one texture. */
export class Mipmaps {
    private readonly pipeline: GPURenderPipeline;
    /** Each copy, with the bind group that reads the one before it. */
    private readonly levels: { view: GPUTextureView; source: GPUBindGroup; width: number; height: number }[] = [];

    /**
     * @param device Device that owns the texture.
     * @param texture Color texture created with its `mipLevelCount`, for rendering and sampling.
     */
    constructor(device: GPUDevice, texture: GPUTexture) {
        const module = device.createShaderModule({ label: 'Mipmap shader', code: shader });
        this.pipeline = device.createRenderPipeline({
            label: 'Mipmap pipeline', layout: 'auto',
            vertex: { module, entryPoint: 'vertex' },
            fragment: { module, entryPoint: 'fragment', targets: [{ format: texture.format }] },
        });
        const sampler = device.createSampler({ minFilter: 'linear', magFilter: 'linear' });
        const viewOf = (baseMipLevel: number) => texture.createView({ baseMipLevel, mipLevelCount: 1 });
        for (let level = 1; level < texture.mipLevelCount; level++) {
            this.levels.push({
                view: viewOf(level),
                source: device.createBindGroup({ layout: this.pipeline.getBindGroupLayout(0), entries: [
                    { binding: 0, resource: viewOf(level - 1) }, { binding: 1, resource: sampler },
                ] }),
                width: Math.max(1, texture.width >> level),
                height: Math.max(1, texture.height >> level),
            });
        }
    }

    /**
     * Fills the copies inside a rectangle of the full-size texture, the part that was drawn.
     *
     * @param encoder Encoder of the frame, after the pass that drew the full size.
     * @param rect Rectangle in pixels of the full size.
     */
    encode(encoder: GPUCommandEncoder, rect: { x: number; y: number; width: number; height: number }): void {
        this.levels.forEach(({ view, source, width, height }, i) => {
            const scale = 2 ** (i + 1);
            // Samples at the edge of the rectangle read one pixel past it.
            const x = Math.max(0, Math.floor(rect.x / scale) - 1);
            const y = Math.max(0, Math.floor(rect.y / scale) - 1);
            const right = Math.min(width, Math.ceil((rect.x + rect.width) / scale) + 1);
            const bottom = Math.min(height, Math.ceil((rect.y + rect.height) / scale) + 1);
            const pass = encoder.beginRenderPass({ label: 'Mipmap pass', colorAttachments: [{ view, loadOp: 'clear', storeOp: 'store' }] });
            pass.setPipeline(this.pipeline);
            pass.setBindGroup(0, source);
            pass.setScissorRect(x, y, right - x, bottom - y);
            pass.draw(3);
            pass.end();
        });
    }
}
