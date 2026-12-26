/**
 * @module MapCamera
 * Map camera that reports its own changes.
 *
 * This module defines `MapCamera`, the `Camera` an `AutkMap` navigates with.
 * Every call that moves, turns, resets or resizes it runs a change callback,
 * which on-demand rendering uses to schedule the next frame. Rebuilding the
 * matrices with `update()` changes nothing, so it does not report.
 */

import { Camera } from '@urban-toolkit/autk-core';
import type { CameraProjection, CameraState } from '@urban-toolkit/autk-core';

/** One CSS pixel at the focus plane, including cameras with explicit orthographic bounds. */
export function worldUnitsPerPixel(camera: Camera, cssHeight: number, distance: number): number {
    const depth = camera.getProjection() === 'orthographic' ? 1 : Math.max(1, distance);
    return 2 * depth / (Math.abs(camera.getProjectionMatrix()[5]) * cssHeight);
}

/**
 * Camera that runs a callback after each change to its view or viewport.
 *
 * Mouse, touch, keyboard and resize handlers, `CameraMotion` animations and
 * application code all change the map camera through these methods, so one
 * callback observes every camera change.
 */
export class MapCamera extends Camera {
    private static readonly ZOOM_CLEARANCE = 1;
    /** Callback run after each change. Unset while the base constructor resets the camera. */
    private _onChange?: () => void;
    private _listeners?: Set<() => void>;

    /**
     * Creates a camera at the default map view.
     *
     * @param onChange Callback run after each change to the camera's view or viewport.
     * @param getMaxSurfaceHeight Maximum loaded elevation in workspace units; defaults to flat ground.
     * @throws Never throws.
     */
    constructor(onChange: () => void, private readonly getMaxSurfaceHeight: () => number = () => 0) {
        super();
        this._onChange = onChange;
    }

    /** Subscribes an additional listener to camera changes and returns an unsubscribe function. */
    addChangeListener(listener: () => void): () => void {
        (this._listeners ??= new Set()).add(listener);
        return () => {
            this._listeners?.delete(listener);
        };
    }

    private notify(): void {
        this._onChange?.();
        if (!this._listeners) return;
        for (const listener of this._listeners) {
            listener();
        }
    }

    /** Resets the camera, then reports the change. */
    override resetCamera(wUp: number[], wLookAt: number[], wEye: number[], far?: number, near?: number): void {
        super.resetCamera(wUp, wLookAt, wEye, far, near);
        this.notify();
    }

    /** Resizes the viewport, then reports the change. */
    override resize(width: number, height: number): void {
        super.resize(width, height);
        this.notify();
    }

    protected override getZoomFloor(): number {
        return this.getMaxSurfaceHeight() + MapCamera.ZOOM_CLEARANCE;
    }

    /** Move the perspective near plane inward as the eye approaches the highest surface. */
    override getNear(): number {
        if (this.getProjection() !== 'perspective') return super.getNear();
        const near = super.getNear();
        const clearance = this.wEye[2] - this.getMaxSurfaceHeight();
        return Math.min(near, Math.max(near / 1024, clearance / 4));
    }

    /** Zooms at the cursor, then reports the change. */
    override zoom(delta: number, x: number, y: number): void {
        super.zoom(delta, x, y);
        this.notify();
    }

    /** Pans, then reports the change. */
    override translate(dx: number, dy: number): void {
        super.translate(dx, dy);
        this.notify();
    }

    /** Rotates around the world Z axis, then reports the change. */
    override yaw(delta: number): void {
        super.yaw(delta);
        this.notify();
    }

    /** Turns the view around the ground under a normalized screen point (y up), then reports the change. */
    turnAt(delta: number, x: number, y: number): void {
        this.update();
        // Near the horizon the ground is arbitrarily far away. Bound the anchor so the eye cannot be flung across the map.
        const [ax, ay] = this.getGroundPoint(x, y, 10 * Math.max(Math.abs(this.wEye[2]), 1));
        const dx = this.wEye[0] - ax, dy = this.wEye[1] - ay;
        const cos = Math.cos(delta), sin = Math.sin(delta);
        this.wEye[0] = ax + dx * cos - dy * sin;
        this.wEye[1] = ay + dx * sin + dy * cos;
        super.yaw(delta);
        this.notify();
    }

    /** Tilts, then reports the change. */
    override pitch(delta: number): void {
        super.pitch(delta);
        this.notify();
    }

    /** Switches to an orthographic view, then reports the change. */
    override setOrthographicBounds(left: number, right: number, bottom: number, top: number): void {
        super.setOrthographicBounds(left, right, bottom, top);
        this.notify();
    }

    /** Restores the complete camera view, then reports the change for on-demand rendering. */
    override restoreState(state: CameraState): void {
        super.restoreState(state);
        this.notify();
    }

    /** Switches between a perspective and a lasting orthographic projection, then reports the change. */
    override setProjection(projection: CameraProjection): void {
        super.setProjection(projection);
        this.notify();
    }
}
