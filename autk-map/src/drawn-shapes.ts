/**
 * @module DrawnShapes
 * What the drawing tools show on the map, painted in its own canvas: boundaries kept in view, the area or arrow being
 * drawn, the lens, and the markers of their vertices.
 *
 * Tools give shapes in longitude and latitude, and the map asks for them at every frame, so they stay on the ground as
 * the view changes. Strokes and markers keep their size in the canvas's CSS pixels. Shapes never contribute picking
 * IDs or depth.
 */
import { TriangulatorPolygons } from '@urban-toolkit/autk-core';
import type { LonLat } from '@urban-toolkit/autk-core';
import type { AutkMap } from './map';
import { parseCssColorToRgb } from './map-style';
import { ARROW_STYLE, arrowHead } from './selection-overlay';
import shader from './shaders/drawn-shapes.wgsl';

/** A shape of a drawing tool, in longitude and latitude. */
export interface DrawnShape {
    /** A closed outline kept in view, the area being drawn (tinted from its third vertex on), an arrow, or the outline of the lens. */
    kind: 'boundary' | 'area' | 'arrow' | 'lens';
    /** Vertices, without a closing copy of the first. */
    points: readonly LonLat[];
    color: string;
    /** How many vertices carry a marker, from the first on. */
    markers: number;
    /** Below the buildings of a flat map rather than over everything. */
    ground: boolean;
}

type XY = [number, number];

/** Kinds of instances, as the shader numbers them. */
export const INSTANCE_KINDS = { boundary: 0, area: 1, arrow: 2, marker: 3, fill: 4, lens: 5 } as const;
/** Floats of an instance: two ends, a further corner, color with its alpha, kind, dash phase and canvas size. */
export const INSTANCE_FLOATS = 14;
/** Samples of an edge over terrain, so that it follows the elevation. */
const TERRAIN_SAMPLES = 12;
/** Pixels from the start of a dash to the next. */
const DASH_PERIOD = 9;

const between = (a: LonLat, b: LonLat, t: number): LonLat => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];

/** Projects shapes to the canvas, as instances for the shader in drawing order. */
export function placeShapes(map: AutkMap, shapes: readonly DrawnShape[]): Float32Array<ArrayBuffer> {
    const { cssWidth, cssHeight } = map.renderer;
    // A page can show the canvas larger or smaller than its layout. Strokes follow the layout, as the canvas does.
    const shown = map.canvas.getBoundingClientRect();
    const samples = map.hasTerrain ? TERRAIN_SAMPLES : 1;
    const values: number[] = [];
    /** Where a place on the ground is on the canvas, or `null` behind the camera. */
    const toCanvas = ([lon, lat]: LonLat): XY | null => {
        const at = map.lonLatToScreen(lon, lat);
        return at && [at[0] * cssWidth / shown.width, at[1] * cssHeight / shown.height];
    };
    /** How far a line reaches on the canvas from a place in front of the camera toward one behind it. */
    const lastInFront = (from: LonLat, to: LonLat): XY | null => {
        let front = 0, behind = 1;
        for (let i = 0; i < 12; i++) {
            const middle = (front + behind) / 2;
            if (toCanvas(between(from, to, middle))) front = middle;
            else behind = middle;
        }
        return toCanvas(between(from, to, front));
    };
    for (const { kind, points, color, markers } of shapes) {
        const { r, g, b, alpha } = parseCssColorToRgb(color);
        const emit = (instance: keyof typeof INSTANCE_KINDS, start: XY, end: XY, corner = end, phase = 0) => {
            values.push(...start, ...end, ...corner, r / 255, g / 255, b / 255, alpha, INSTANCE_KINDS[instance], phase, cssWidth, cssHeight);
        };
        const vertices = kind !== 'arrow' && points.length > 2 ? [...points, points[0]] : points;
        const places = vertices.flatMap((vertex, i) => {
            const next = vertices[i + 1];
            return next ? Array.from({ length: samples }, (_, s) => between(vertex, next, s / samples)) : [vertex];
        });
        const path = places.map(toCanvas);

        const area = path.filter(point => point !== null);
        if (kind === 'area' && points.length > 2 && area.length === path.length) {
            const [{ flatIds }] = TriangulatorPolygons.polygonToMesh({
                type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [area] },
            }, [0, 0]);
            for (let i = 0; i < flatIds.length; i += 3) emit('fill', area[flatIds[i]], area[flatIds[i + 1]], area[flatIds[i + 2]]);
        }

        let phase = 0;
        let last: [XY, XY] | null = null;
        for (let i = 1; i < path.length; i++) {
            // An edge that runs behind the camera is drawn up to there.
            const start = path[i - 1] ?? (path[i] && lastInFront(places[i], places[i - 1]));
            const end = path[i] ?? (path[i - 1] && lastInFront(places[i - 1], places[i]));
            if (!start || !end) continue;
            const length = Math.hypot(end[0] - start[0], end[1] - start[1]);
            if (length < 0.001) continue;
            emit(kind, start, end, end, phase);
            phase = (phase + length) % DASH_PERIOD;
            last = [start, end];
        }
        if (kind === 'arrow' && last) {
            const [left, tip, right] = arrowHead(...last, ARROW_STYLE.headPx);
            emit('arrow', tip, left);
            emit('arrow', tip, right);
        }
        for (let i = 0; i < markers; i++) {
            const at = path[i * samples];
            if (at) emit('marker', at, at);
        }
    }
    return new Float32Array(values);
}

/** Paints the shapes of every drawing tool of one map. */
export class DrawnShapes {
    private readonly tools = new Map<object, () => readonly DrawnShape[]>();
    /** One buffer for the shapes on the ground and one for those over the map: a frame draws both. */
    private readonly buffers = new Map<boolean, GPUBuffer>();
    /** Pipelines for a pass with depth, as the flat map's, and for one without. */
    private readonly pipelines = new Map<boolean, GPURenderPipeline>();

    /** Reads what a tool shows at every frame from now on, or no longer. */
    set(tool: object, shapes: (() => readonly DrawnShape[]) | null): void {
        if (shapes) this.tools.set(tool, shapes);
        else this.tools.delete(tool);
    }

    /** Draws in the main pass of a flat map: the shapes on the ground before its buildings, the others after them. */
    render(map: AutkMap, pass: GPURenderPassEncoder, ground: boolean): void {
        const instances = placeShapes(map, this.shapes().filter(shape => shape.ground === ground));
        if (instances.length) this.draw(map, pass, instances, ground, true);
    }

    /** Draws every shape over a map with terrain, in a pass of its own. */
    renderOverTerrain(map: AutkMap): void {
        const instances = placeShapes(map, this.shapes());
        if (!instances.length) return;
        const pass = map.renderer.beginMainColorRenderPass('load');
        this.draw(map, pass, instances, false, false);
        pass.end();
    }

    destroy(): void {
        this.tools.clear();
        for (const buffer of this.buffers.values()) buffer.destroy();
        this.buffers.clear();
        this.pipelines.clear();
    }

    private shapes(): DrawnShape[] {
        return [...this.tools.values()].flatMap(read => {
            try {
                return read();
            } catch (error) {
                // A tool asks the app for its color, and a failure there must not stop the map.
                console.error('A drawing tool of the map failed:', error);
                return [];
            }
        });
    }

    private draw(map: AutkMap, pass: GPURenderPassEncoder, instances: Float32Array<ArrayBuffer>, ground: boolean, depth: boolean): void {
        const { device } = map.renderer;
        let buffer = this.buffers.get(ground);
        if (!buffer || buffer.size < instances.byteLength) {
            buffer?.destroy();
            buffer = device.createBuffer({
                label: 'Drawn shapes', size: 2 * instances.byteLength, usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST,
            });
            this.buffers.set(ground, buffer);
        }
        let pipeline = this.pipelines.get(depth);
        if (!pipeline) {
            pipeline = this.createPipeline(map, depth);
            this.pipelines.set(depth, pipeline);
        }
        device.queue.writeBuffer(buffer, 0, instances);
        pass.setPipeline(pipeline);
        pass.setVertexBuffer(0, buffer);
        pass.draw(4, instances.length / INSTANCE_FLOATS);
    }

    private createPipeline(map: AutkMap, depth: boolean): GPURenderPipeline {
        const { device, canvasFormat, sampleCount } = map.renderer;
        const module = device.createShaderModule({ code: shader });
        return device.createRenderPipeline({
            label: 'Drawn shapes', layout: 'auto',
            vertex: { module, entryPoint: 'vertex', buffers: [{
                arrayStride: INSTANCE_FLOATS * 4, stepMode: 'instance',
                attributes: [
                    { shaderLocation: 0, offset: 0, format: 'float32x4' },
                    { shaderLocation: 1, offset: 16, format: 'float32x2' },
                    { shaderLocation: 2, offset: 24, format: 'float32x4' },
                    { shaderLocation: 3, offset: 40, format: 'float32x4' },
                ],
            }] },
            fragment: { module, entryPoint: 'fragment', targets: [{ format: canvasFormat, blend: {
                color: { srcFactor: 'src-alpha', dstFactor: 'one-minus-src-alpha' },
                alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' },
            } }] },
            primitive: { topology: 'triangle-strip' },
            ...(depth ? { depthStencil: { format: 'depth32float', depthWriteEnabled: false, depthCompare: 'always' } } : {}),
            multisample: { count: sampleCount },
        });
    }
}
