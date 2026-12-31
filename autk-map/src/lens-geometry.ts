import { pointInGeometry } from '@urban-toolkit/autk-core';
import type { Polygon, MultiPolygon, Position } from 'geojson';
import type { MapBounds } from './api';
import type { CameraPhase } from './types-events';

export type XY = [number, number];
/** All coordinates and radii are in workspace units. */
export type LensShape =
    | { type: 'rectangle'; bounds: MapBounds }
    | { type: 'circle'; center: XY; radius: number }
    | { type: 'polygon'; geometry: Polygon | MultiPolygon };

export interface LensOptions {
    shape: LensShape;
    visible?: boolean;
    editable?: boolean;
    style?: { strokeColor?: string; showHandles?: boolean };
}
export interface LensState extends LensOptions {
    id: string;
}
export interface LensChangeEvent {
    id: string;
    lens: LensState | null;
    phase: CameraPhase;
    source: 'api' | 'keyboard' | 'pointer';
}
export interface LensSnapshot {
    version: 1;
    crs: string;
    lenses: LensState[];
    active: string | null;
}

/** Return the outline rings without the duplicate closing vertex. */
export function outlines(shape: LensShape): XY[][] {
    if (shape.type === 'rectangle') {
        const [a, b, c, d] = shape.bounds;
        return [
            [
                [a, b],
                [c, b],
                [c, d],
                [a, d],
            ],
        ];
    }
    if (shape.type === 'circle') {
        const {
            center: [x, y],
            radius,
        } = shape;
        return [
            Array.from({ length: 96 }, (_, i): XY => {
                const a = (i * Math.PI) / 48;
                return [x + radius * Math.cos(a), y + radius * Math.sin(a)];
            }),
        ];
    }
    return rings(shape.geometry).map((r) => r.slice(0, -1).map(([x, y]): XY => [x, y]));
}

export function rings(geometry: Polygon | MultiPolygon): Position[][] {
    return geometry.type === 'Polygon' ? geometry.coordinates : geometry.coordinates.flat();
}

export function extent(shape: LensShape): MapBounds {
    if (shape.type === 'rectangle') return [...shape.bounds];
    if (shape.type === 'circle') {
        const {
            center: [x, y],
            radius: r,
        } = shape;
        return [x - r, y - r, x + r, y + r];
    }
    const box: MapBounds = [Infinity, Infinity, -Infinity, -Infinity];
    for (const ring of rings(shape.geometry))
        for (const [x, y] of ring) {
            box[0] = Math.min(box[0], x);
            box[1] = Math.min(box[1], y);
            box[2] = Math.max(box[2], x);
            box[3] = Math.max(box[3], y);
        }
    return box;
}

export function covers(shape: LensShape, [x, y]: XY): boolean {
    if (shape.type === 'polygon') return pointInGeometry([x, y], shape.geometry);
    if (shape.type === 'circle') return Math.hypot(x - shape.center[0], y - shape.center[1]) <= shape.radius;
    const [a, b, c, d] = shape.bounds;
    return x >= a && y >= b && x <= c && y <= d;
}

export function orient(a: Position, b: Position, c: Position): number {
    return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
}

export function crosses(a: Position, b: Position, c: Position, d: Position): boolean {
    return (
        [0, 1].every((i) => Math.max(a[i], b[i]) >= Math.min(c[i], d[i]) && Math.max(c[i], d[i]) >= Math.min(a[i], b[i])) &&
        orient(a, b, c) * orient(a, b, d) <= 0 &&
        orient(c, d, a) * orient(c, d, b) <= 0
    );
}

export function validateShape(shape: LensShape): void {
    if (shape.type === 'rectangle') {
        const b = shape.bounds;
        if (!(b.length === 4 && b[0] < b[2] && b[1] < b[3]))
            throw new Error('A lens needs bounds with minX < maxX and minY < maxY.');
    } else if (shape.type === 'circle') {
        if (!(shape.radius > 0) || shape.center.length !== 2) throw new Error('A circle needs a center and positive radius.');
    } else if (shape.type === 'polygon' && ['Polygon', 'MultiPolygon'].includes(shape.geometry.type)) {
        const polygons = shape.geometry.type === 'Polygon' ? [shape.geometry.coordinates] : shape.geometry.coordinates;
        if (!polygons.length || polygons.some((p) => !p.length)) throw new Error('Empty lens polygon.');
        const segments: [Position, Position][] = [];
        for (const polygon of polygons)
            for (const [index, ring] of polygon.entries()) {
                const last = ring.length - 1;
                if (
                    last < 3 ||
                    ring.some((p) => p.length !== 2 || !p.every(Number.isFinite)) ||
                    ring[0].some((v, i) => v !== ring[last][i])
                )
                    throw new Error('Expected a closed 2D lens ring.');
                if (index && !pointInGeometry(ring[0] as XY, { type: 'Polygon', coordinates: [polygon[0]] }))
                    throw new Error('A lens hole must be inside its outer ring.');
                const start = segments.length;
                let area = 0;
                for (let i = 0; i < last; i++) {
                    const a = ring[i],
                        b = ring[i + 1];
                    if (a[0] === b[0] && a[1] === b[1]) throw new Error('Empty lens edge.');
                    area += orient(ring[0], a, b);
                    for (let j = 0; j < segments.length; j++) {
                        if (j >= start && (j === start + i - 1 || (i === last - 1 && j === start))) continue;
                        if (crosses(...segments[j], a, b)) throw new Error('Intersecting lens edges.');
                    }
                    segments.push([a, b]);
                }
                if (!area) throw new Error('Empty lens ring.');
            }
        for (const polygon of polygons) {
            for (const other of polygons)
                if (other !== polygon && pointInGeometry(polygon[0][0] as XY, { type: 'Polygon', coordinates: other }))
                    throw new Error('Overlapping lens polygons.');
            for (const hole of polygon.slice(1))
                for (const other of polygon.slice(1))
                    if (hole !== other && pointInGeometry(hole[0] as XY, { type: 'Polygon', coordinates: [other] }))
                        throw new Error('Nested lens holes.');
        }
    } else throw new Error('Unsupported lens shape.');
    if (!extent(shape).every(Number.isFinite)) throw new Error('Lens outside workspace CRS.');
}

/** Translate or scale around the center in workspace units. */
export function transformLens(shape: LensShape, dx: number, dy: number, scale = 1): LensShape {
    const [a, b, c, d] = extent(shape);
    const x = (a + c) / 2,
        y = (b + d) / 2;
    const point = ([u, v]: Position): XY => [x + (u - x) * scale + dx, y + (v - y) * scale + dy];
    if (shape.type === 'circle') return { type: 'circle', center: point(shape.center), radius: shape.radius * scale };
    if (shape.type === 'rectangle') return { type: 'rectangle', bounds: [...point([a, b]), ...point([c, d])] };
    const copy = structuredClone(shape);
    for (const ring of rings(copy.geometry)) for (let i = 0; i < ring.length; i++) ring[i] = point(ring[i]);
    return copy;
}

/** The storage buffer holds a bounding box, a shape descriptor and one vec4 per polygon edge. */
export function packLens(shape: LensShape, [x, y]: readonly number[]): Float32Array<ArrayBuffer> {
    const [a, b, c, d] = extent(shape);
    const data = [a - x, b - y, c - x, d - y];
    if (shape.type === 'circle') data.push(shape.center[0] - x, shape.center[1] - y, shape.radius, 1);
    else if (shape.type === 'polygon') {
        data.push(0, 0, 0, 2);
        for (const ring of rings(shape.geometry))
            for (let i = 1; i < ring.length; i++) {
                data.push(ring[i - 1][0] - x, ring[i - 1][1] - y, ring[i][0] - x, ring[i][1] - y);
            }
    } else data.push(0, 0, 0, 0);
    return new Float32Array(data);
}
