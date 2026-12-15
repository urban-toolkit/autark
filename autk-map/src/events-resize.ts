/**
 * @module ResizeEvents
 * Canvas resize controller for a map instance.
 *
 * This module defines the `ResizeEvents` class, which keeps the map viewport in
 * sync with the canvas layout size. It updates the camera and renderer using the
 * canvas's current CSS dimensions and the active device pixel ratio, then notifies
 * the map UI so overlay layout can react to the new viewport size.
 */

import { AutkMap } from './map';

/**
 * Canvas resize controller for the map viewport.
 *
 * The canvas observer handles layout changes within a page. The window listener
 * also accounts for device pixel ratio changes.
 */
export class ResizeEvents {
    /** Reference to the owning map instance. */
    private _map: AutkMap;

    /** Bound resize handler stored for add/remove listener symmetry. */
    private _onResize: () => void;
    private _observer?: ResizeObserver;
    private _size?: { width: number; height: number; pixelRatio: number };

    /**
     * Creates a resize interaction controller for a map instance.
     *
     * @param map Target map instance.
     */
    constructor(map: AutkMap) {
        this._map = map;
        this._onResize = () => this.resize();
    }

    /** Observes the canvas layout and window size. */
    bindEvents(): void {
        window.addEventListener('resize', this._onResize);
        if (typeof ResizeObserver !== 'undefined' && !this._observer) {
            this._observer = new ResizeObserver(() => this.resize(true));
            this._observer.observe(this._map.canvas);
        }
    }

    /** Removes the resize listeners from the canvas and window. */
    destroyEvents(): void {
        window.removeEventListener('resize', this._onResize);
        this._observer?.disconnect();
        this._observer = undefined;
        this._size = undefined;
    }

    /**
     * Synchronizes the map viewport with the canvas's current layout size.
     *
     * The method reads the canvas element's `offsetWidth` and `offsetHeight`,
     * uses `window.devicePixelRatio` with a fallback of `1`, then propagates the
     * updated dimensions to the camera, renderer, and UI. It does not modify the
     * canvas size directly in this class; resizing is delegated to the renderer.
     *
     * @returns Nothing. The camera, renderer, and UI are updated for the current viewport size.
     */
    resize(onlyWhenChanged = false): void {
        const canvas = this._map.canvas;
        const width = canvas.offsetWidth;
        const height = canvas.offsetHeight;
        const devicePixelRatio = window.devicePixelRatio || 1;
        if (!width || !height) return;
        const previous = this._size;
        if (onlyWhenChanged && previous?.width === width && previous.height === height && previous.pixelRatio === devicePixelRatio) return;
        this._size = { width, height, pixelRatio: devicePixelRatio };

        this._map.camera.resize(width, height);
        this._map.renderer.resize(width, height, devicePixelRatio);
        this._map.ui.handleResize();
    }
}
