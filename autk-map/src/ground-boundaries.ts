import type { Ring } from '@urban-toolkit/autk-core';
import type { AutkMap } from './map';
import { parseCssColorToRgb } from './map-style';
import shader from './shaders/ground-boundaries.wgsl';

export interface GroundBoundary {
    ring: Ring;
    color: string;
    markers: boolean;
}

const STRIDE = 10;

/** One instanced pass for all committed outlines. It never contributes picking IDs or depth. */
export class GroundBoundaries {
    private readonly groups = new Map<object, readonly GroundBoundary[]>();
    private pipeline?: GPURenderPipeline;
    private buffer?: GPUBuffer;
    private data = new Float32Array(0);

    set(owner: object, boundaries: readonly GroundBoundary[]): void {
        if (boundaries.length) this.groups.set(owner, boundaries);
        else this.groups.delete(owner);
    }

    render(map: AutkMap, pass: GPURenderPassEncoder): void {
        if (!this.groups.size) return;
        const { device, canvasFormat, sampleCount } = map.renderer;
        const { width, height } = map.canvas.getBoundingClientRect();
        if (!width || !height) return;
        let required = 0;
        for (const group of this.groups.values()) {
            for (const { ring, markers } of group) required += ring.length * (markers ? 2 : 1);
        }
        if (required * STRIDE > this.data.length) {
            this.buffer?.destroy();
            this.data = new Float32Array(Math.max(required * STRIDE, this.data.length * 2));
            this.buffer = device.createBuffer({
                label: 'Ground boundaries', size: this.data.byteLength,
                usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST,
            });
        }
        let offset = 0;
        for (const group of this.groups.values()) {
            for (const { ring, color, markers } of group) {
                const points = ring.map(([lon, lat]) => map.lonLatToScreen(lon, lat));
                const { r, g, b } = parseCssColorToRgb(color);
                const emit = (a: [number, number], end: [number, number], phase: number) => {
                    this.data.set([a[0], a[1], end[0], end[1], r / 255, g / 255, b / 255, phase, width, height], offset);
                    offset += STRIDE;
                };
                let phase = 0;
                for (let i = 0; i < points.length; i++) {
                    const a = points[i];
                    const end = points[(i + 1) % points.length];
                    if (!a || !end) continue;
                    const length = Math.hypot(end[0] - a[0], end[1] - a[1]);
                    if (length < 0.001) continue;
                    emit(a, end, phase);
                    phase = (phase + length) % 9;
                }
                if (markers) for (const point of points) if (point) emit(point, point, -1);
            }
        }
        if (!offset || !this.buffer) return;
        if (!this.pipeline) {
            const module = device.createShaderModule({ code: shader });
            this.pipeline = device.createRenderPipeline({
                label: 'Ground boundaries', layout: 'auto',
                vertex: { module, entryPoint: 'vertex', buffers: [{
                    arrayStride: STRIDE * 4, stepMode: 'instance',
                    attributes: [
                        { shaderLocation: 0, offset: 0, format: 'float32x4' },
                        { shaderLocation: 1, offset: 16, format: 'float32x4' },
                        { shaderLocation: 2, offset: 32, format: 'float32x2' },
                    ],
                }] },
                fragment: { module, entryPoint: 'fragment', targets: [{ format: canvasFormat, blend: {
                    color: { srcFactor: 'src-alpha', dstFactor: 'one-minus-src-alpha' },
                    alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' },
                } }] },
                primitive: { topology: 'triangle-strip' },
                depthStencil: { format: 'depth32float', depthWriteEnabled: false, depthCompare: 'always' },
                multisample: { count: sampleCount },
            });
        }
        device.queue.writeBuffer(this.buffer, 0, this.data, 0, offset);
        pass.setPipeline(this.pipeline);
        pass.setVertexBuffer(0, this.buffer);
        pass.draw(4, offset / STRIDE);
    }

    destroy(): void {
        this.groups.clear();
        this.buffer?.destroy();
        this.buffer = undefined;
        this.pipeline = undefined;
        this.data = new Float32Array(0);
    }
}
