/**
 * @module MouseEvents
 * Pointer and mouse interaction controller for the map canvas.
 *
 * This module defines the `MouseEvents` class, which translates DOM pointer,
 * wheel, and double-click input into camera navigation and picking behavior
 * for an `AutkMap` instance. It coordinates drag state, pointer-position
 * tracking, and event binding so map interactions continue to work even when
 * listeners are attached at the document level.
 */

import type { MapOptions } from './api';
import type { MapCamera } from './map-camera';
import { MouseStatus, type MapPickGesture } from './types-events';
import { AutkMap } from './map';

/**
 * Handles pointer interactions for the map canvas.
 *
 * This controller binds DOM pointer, wheel, and double-click events to the
 * map camera and active picking layer. It is responsible for panning,
 * orbit-style rotation, scroll-wheel zooming, and forwarding double-click
 * positions to the currently pick-enabled layer.
 *
 * All drag-related listeners (`pointerdown`, `pointermove`, `pointerup`) are
 * registered on the document in capture phase during `bindEvents()`, before
 * any third-party script (e.g. Playwright's recorder) can be injected. This
 * guarantees our handlers fire first regardless of overlay elements or
 * injected capture listeners added later.
 */
export class MouseEvents {
    /** Reference to the owning map instance. */
    private _map!: AutkMap;
    /** Last recorded pointer position in canvas-local CSS pixels. */
    private _lastPoint: number[];
    /** Current pointer interaction state. */
    private _status: MouseStatus;
    private owner: { id: number; type: string; startMs: number } | null = null;
    private static readonly TAP_RADIUS = 8;
    private static readonly TAP_MS = 500;
    private readonly onBlur = () => this.cancelGesture();
    private readonly onVisibility = () => { if (document.hidden) this.cancelGesture(); };
    /** Escape gives up a drag of the lens, as it does the drag of a region. A press focuses the canvas. */
    private readonly onKey = (event: KeyboardEvent) => {
        if (event.key !== 'Escape' || !this._map.lensTool?.isDragged) return;
        event.preventDefault();
        this.cancelGesture();
    };
    private readonly onLost = (event: PointerEvent) => {
        if (this._activePointers.has(event.pointerId) || this.owner?.id === event.pointerId) {
            this.cancelGesture();
        } else {
            this._map.handleSelectionPointerCancel?.(event);
        }
    };

    /** Active touch pointers keyed by pointer id, stored in canvas-local CSS pixels. */
    private _activePointers: Map<number, number[]> = new Map();
    // Before recognition, compare with the original pair so slow motion accumulates.
    private pair: { center: number[]; distance: number; angle: number; a: number[]; b: number[] } | null = null;
    private mode: 'pinch' | 'orbit' | 'twist' | 'pitch' | null = null;
    /** Contact pair at the start of the gesture, used to decide when a twist joins a pinch or the reverse. */
    private firstPair: typeof this.pair = null;
    private pinchTwist = false;
    /** Sample both contacts together once per frame, including a stationary pivot. */
    private gestureFrame: number | null = null;
    private pendingDelete?: (release: PointerEvent) => void;
    private static readonly SCALE_THRESHOLD = Math.log(1.05);
    private static readonly ANGLE_THRESHOLD = Math.PI / 36;
    private static readonly PARALLEL_PX = 8;
    /** Larger thresholds before a second motion joins, so an ordinary pinch does not turn the map. */
    private static readonly JOIN_SCALE = Math.log(1.1);
    private static readonly JOIN_ANGLE = Math.PI / 18;

    /** Bound wheel handler reference used for safe add/remove listener calls. */
    private _onWheel: (e: WheelEvent) => void;
    /** Bound pointerdown handler reference used for safe add/remove listener calls. */
    private _onPointerDown: (e: PointerEvent) => void;
    /** Bound pointerup handler reference used for safe add/remove listener calls. */
    private _onPointerUp: (e: PointerEvent) => void;
    /** Bound pointercancel handler reference used for safe add/remove listener calls. */
    private _onPointerCancel: (e: PointerEvent) => void;
    /** Bound contextmenu handler reference used for safe add/remove listener calls. */
    private _onContextMenu: (e: PointerEvent) => void;
    /** Bound pointermove handler reference used for safe add/remove listener calls. */
    private _onPointerMove: (e: PointerEvent) => void;
    /** Bound double-click handler reference used for safe add/remove listener calls. */
    private _onDblClick: (e: MouseEvent) => void;
    /** Previous inline touch-action value restored during teardown. */
    private _previousTouchAction: string = '';
    /** Previous inline iOS touch callout value restored during teardown. */
    private _previousWebkitTouchCallout: string = '';
    private hoverTimer: ReturnType<typeof setTimeout> | null = null;
    private lastHoverAt = -Infinity;
    private hoverPoint: [number, number, number, number] | null = null;
    private readonly onHoverLeave = () => {
        this.endHover();
        this._map.lensTool?.hover(null);
    };
    private _cameraMovedDuringDrag = false;
    private _pickPointer: number | null = null;
    /** A compatibility dblclick is a MouseEvent and can lack the original pointer type. */
    private lastPressWasTouch = false;
    private _wheelEndTimer: ReturnType<typeof setTimeout> | null = null;
    private static readonly WHEEL_END_DELAY_MS = 180;

    /**
     * Creates a mouse and pointer interaction controller for a map instance.
     *
     * @param map Map instance whose camera navigation and picking behavior are controlled by pointer input.
     * @param pickOn Gesture that triggers feature picking.
     */
    constructor(map: AutkMap, private readonly pickOn: NonNullable<MapOptions['pickOn']> = 'double-click',
        private readonly touchOrbit: 'centroid' | 'twist' | 'off' = 'centroid') {
        this._map = map;
        this._lastPoint = [0, 0];
        this._status = MouseStatus.IDLE;

        this._onWheel = this.mouseWheel.bind(this);
        this._onPointerDown = this.pointerDown.bind(this);
        this._onPointerUp = this.pointerUp.bind(this);
        this._onPointerCancel = this.pointerUp.bind(this);
        this._onContextMenu = this.contextMenu.bind(this);
        this._onPointerMove = this.pointerMove.bind(this);
        this._onDblClick = this.mouseDoubleClick.bind(this);
    }

    /**
     * Attaches all pointer listeners.
     *
     * Drag listeners are registered on the document in capture phase so they
     * are added before Playwright's recorder (or any other injected script)
     * and therefore fire first in the event propagation chain.
     *
     * Canvas-scoped listeners handle wheel, context-menu suppression, and
     * double-click picking. Document-scoped listeners allow an active drag to
     * continue receiving move and release events even when the pointer leaves
     * the canvas bounds.
     *
     * @returns Attaches the bound event handlers to the canvas and document.
     */
    bindEvents(): void {
        const canvas = this._map.renderer.canvas;
        const canvasStyle = canvas.style;

        this._previousTouchAction = canvasStyle.touchAction;
        this._previousWebkitTouchCallout = canvasStyle.getPropertyValue('-webkit-touch-callout');

        canvasStyle.touchAction = 'none';
        canvasStyle.setProperty('-webkit-touch-callout', 'none');

        canvas.addEventListener('wheel', this._onWheel, { passive: false });
        canvas.addEventListener('contextmenu', this._onContextMenu as any, false);
        if (this.pickOn !== 'click') canvas.addEventListener('dblclick', this._onDblClick, false);
        canvas.addEventListener('lostpointercapture', this.onLost);
        canvas.addEventListener('keydown', this.onKey);
        window.addEventListener('blur', this.onBlur);
        document.addEventListener('visibilitychange', this.onVisibility);
        canvas.addEventListener('pointerleave', this.onHoverLeave);
        document.addEventListener('pointerdown', this._onPointerDown, { capture: true });
        document.addEventListener('pointermove', this._onPointerMove, { capture: true });
        document.addEventListener('pointerup',   this._onPointerUp,   { capture: true });
        document.addEventListener('pointercancel', this._onPointerCancel, { capture: true });
    }

    /**
     * Removes all pointer listeners.
     *
     * This should be called during map teardown to prevent further pointer
     * handling and to release the listener references registered by
     * `bindEvents()`.
     *
     * @returns Detaches the registered event handlers from the canvas and document.
     */
    destroyEvents(): void {
        const canvas = this._map.renderer.canvas;
        const canvasStyle = canvas.style;

        canvasStyle.touchAction = this._previousTouchAction;
        canvasStyle.setProperty('-webkit-touch-callout', this._previousWebkitTouchCallout);

        canvas.removeEventListener('wheel', this._onWheel);
        canvas.removeEventListener('contextmenu', this._onContextMenu as any);
        canvas.removeEventListener('dblclick', this._onDblClick);
        canvas.removeEventListener('lostpointercapture', this.onLost);
        canvas.removeEventListener('keydown', this.onKey);
        window.removeEventListener('blur', this.onBlur);
        document.removeEventListener('visibilitychange', this.onVisibility);
        this.cancelGesture(false);
        canvas.removeEventListener('pointerleave', this.onHoverLeave);
        document.removeEventListener('pointerdown', this._onPointerDown, { capture: true });
        document.removeEventListener('pointermove', this._onPointerMove, { capture: true });
        document.removeEventListener('pointerup',   this._onPointerUp,   { capture: true });
        document.removeEventListener('pointercancel', this._onPointerCancel, { capture: true });
    }

    /** Abort owned navigation without turning a cancelled press into a pick. */
    cancelGesture(notify = true): void {
        const canvas = this._map.renderer.canvas;
        const contacts = [...this._activePointers.keys()];
        const moving = this._cameraMovedDuringDrag || this._wheelEndTimer !== null;
        this.owner = null;
        this._status = MouseStatus.IDLE;
        this._pickPointer = null;
        this._cameraMovedDuringDrag = false;
        this._activePointers.clear();
        this.pendingDelete = undefined;
        this.resetPair(null);
        this._map.lensTool?.cancel(notify);
        this.endHover();
        if (this._wheelEndTimer !== null) clearTimeout(this._wheelEndTimer);
        this._wheelEndTimer = null;
        for (const id of contacts) {
            if (canvas.hasPointerCapture?.(id)) canvas.releasePointerCapture(id);
        }
        if (moving && notify) this._map.emitCameraEvent('end', 'pointer');
    }

    private owns(event: PointerEvent): boolean {
        if (!this.owner || event.pointerType !== this.owner.type) return false;
        return event.pointerType === 'touch'
            ? this._activePointers.has(event.pointerId)
            : this.owner.id === event.pointerId;
    }

    /**
     * Suppresses the browser context menu over the map canvas.
     *
     * @param event Pointer event raised for the context-menu gesture.
     * @returns Prevents the browser context menu from opening and stops further propagation.
     */
    contextMenu(event: PointerEvent): void {
        event.preventDefault();
        event.stopPropagation();
    }

    /**
     * Starts a drag when the pointer goes down over the canvas.
     *
     * The canvas bounds check is necessary because this listener fires for
     * all document `pointerdown` events. Clicking the canvas also gives it
     * keyboard focus so canvas-scoped shortcuts become active. Only
     * primary-button and middle-button presses over the map canvas begin a drag
     * interaction.
     *
     * @param event Pointer event raised on press.
     * @returns Records the drag start position and switches the interaction state to drag when the event targets the canvas.
     */
    pointerDown(event: PointerEvent): void {
        const canvas = this._map.renderer.canvas;
        if (event.pointerType === 'touch' && this.owner && this.owner.id !== event.pointerId) {
            this.pendingDelete = undefined;
            this._pickPointer = null;
        }
        if (event.target !== canvas) return;

        if (this.owner && (this.owner.type !== 'touch' || event.pointerType !== 'touch' ||
            this._activePointers.size >= 2 || this._activePointers.has(event.pointerId))) return;
        this.lastPressWasTouch = event.pointerType === 'touch';
        if (this._wheelEndTimer !== null) this.cancelGesture();
        this._map.canvas.focus({ preventScroll: true });

        if (!this.owner && this._map.handleSelectionPointerDown?.(event)) return;

        if (event.button === 0 || event.button === 1) {
            if (!this.owner && event.pointerType === 'touch' && event.button === 0 &&
                event.isPrimary !== false && this._map.selectionTool === 'delete') {
                this.pendingDelete = this._map.prepareSelectionDelete(event);
            }
            this.owner ??= { id: event.pointerId, type: event.pointerType, startMs: event.timeStamp ?? 0 };
            const single = this.pickOn === 'tap-or-double-click' ? this.lastPressWasTouch : this.pickOn !== 'double-click';
            const canPick = single && event.button === 0 && !this._activePointers.size &&
                this._map.selectionTool === 'none';
            this._pickPointer = canPick ? event.pointerId : null;
            if (event.pointerType === 'touch') this.endHover();
            event.preventDefault();
            event.stopPropagation();

            const point = this._getPoint(event);
            this._lastPoint = point;
            this._status = MouseStatus.DRAG;

            const lens = this._map.lensTool;
            // A second finger ends a drag of the lens and starts a pinch. An editing tool leaves the lens where it is.
            if (this._activePointers.size) lens?.release();
            else if (event.button === 0 && !event.shiftKey && this._map.selectionTool === 'none'
                && lens?.press(point, event.pointerType === 'touch')) {
                // The release must arrive even from outside the window, or the lens would stay on the pointer.
                canvas.setPointerCapture?.(event.pointerId);
            }

            if (event.pointerType === 'touch') {
                this._activePointers.set(event.pointerId, point);
                canvas.setPointerCapture?.(event.pointerId);
                if (this._activePointers.size >= 2) {
                    this.resetPair(this._getGesture());
                }
            }
        }
    }

    /**
     * Applies camera pan or orbit while dragging.
     *
     * Only an accepted canvas press can start navigation.
     * During a drag, `Shift` + primary button rotates the camera by updating
     * yaw and pitch; all other supported drags translate the camera.
     *
     * Movement deltas are normalized by the renderer's CSS width and height
     * before being passed to the camera.
     *
     * @param event Pointer event raised on move.
     * @returns Updates the camera and the stored pointer position while an active drag is in progress.
     */
    pointerMove(event: PointerEvent): void {
        if (this.owner && !this.owns(event)) return;
        if (this._map.handleSelectionPointerMove?.(event)) return;

        if (!this.owner && (event.buttons || event.pointerType === 'touch')) return;
        if (event.pointerType === 'touch' && this._activePointers.has(event.pointerId)) {
            this._activePointers.set(event.pointerId, this._getPoint(event));
            if (this._activePointers.size >= 2) {
                event.preventDefault();
                event.stopPropagation();
                if (this.gestureFrame === null) {
                    this.gestureFrame = requestAnimationFrame(() => {
                        this.gestureFrame = null;
                        this.applyPair();
                    });
                }
                return;
            }
        }

        const lens = this._map.lensTool;
        if (this._status !== MouseStatus.DRAG) {
            const isOver = event.pointerType !== 'touch' && event.target === this._map.renderer.canvas;
            // An editing tool shows its own cursor.
            if (this._map.selectionTool === 'none') lens?.hover(isOver ? this._getPoint(event) : null);
            if (this._map.tracksHover && isOver) {
                this.hoverPoint = [...this._getPoint(event), event.clientX, event.clientY];
                if (this.hoverTimer === null) {
                    const read = () => {
                        this.hoverTimer = null;
                        if (!this.hoverPoint || !this._map.tracksHover) return;
                        this.lastHoverAt = performance.now();
                        this._map.queueHover(...this.hoverPoint);
                    };
                    const wait = this.lastHoverAt + this._map.hoverSampleInterval - performance.now();
                    if (wait <= 0) read();
                    else this.hoverTimer = setTimeout(read, wait);
                }
            } else {
                this.endHover();
            }
            return;
        }

        const cssWidth = this._map.renderer.cssWidth;
        const cssHeight = this._map.renderer.cssHeight;
        event.preventDefault();
        event.stopPropagation();

        const point = this._getPoint(event);
        const dx = -point[0] + this._lastPoint[0];
        const dy =  point[1] - this._lastPoint[1];
        if (dx === 0 && dy === 0) return;
        // Keep the original anchor until the cumulative excursion crosses the threshold.
        if (event.pointerType === 'touch' && !this._cameraMovedDuringDrag && !lens?.isDragged &&
            Math.hypot(dx, dy) <= MouseEvents.TAP_RADIUS) return;
        this.endHover();
        if (lens?.drag(point)) {
            this._lastPoint = point;
            return;
        }

        if (!this._cameraMovedDuringDrag) {
            this._cameraMovedDuringDrag = true;
            this._map.emitCameraEvent('start', 'pointer');
        }
        if ((event.buttons & 1) === 1 && event.shiftKey) {
            this._map.camera.yaw(dx / cssWidth);
            this._map.camera.pitch(dy / cssHeight);
        } else {
            this._map.camera.translate(dx / cssWidth, dy / cssHeight);
        }
        this._map.emitCameraEvent('move', 'pointer');

        this._lastPoint = point;
        if (event.pointerType === 'touch') {
            this._activePointers.set(event.pointerId, point);
        }
    }

    /**
     * Ends the current drag interaction.
     *
     * Calls received while the controller is not in drag mode are ignored.
     *
     * @param event Pointer event raised on release.
     * @returns Resets the interaction state to idle and suppresses the handled release event.
     */
    pointerUp(event: PointerEvent): void {
        if (this.owner && !this.owns(event)) return;
        const consumed = event.type === 'pointercancel'
            ? this._map.handleSelectionPointerCancel?.(event)
            : this._map.handleSelectionPointerUp?.(event);
        const canvas = this._map.renderer.canvas;
        if (!this.owner || consumed) return;
        if (event.type === 'pointercancel') {
            this.cancelGesture();
            return;
        }
        // A short pinch may end before the next animation frame. Cancellation never flushes motion.
        if (this.gestureFrame !== null) {
            cancelAnimationFrame(this.gestureFrame);
            this.gestureFrame = null;
            this.applyPair();
        }
        let commitDelete: typeof this.pendingDelete;
        if (event.pointerId === this._pickPointer || this.pendingDelete) {
            const [x, y] = this._getPoint(event);
            const validTap = event.pointerType !== 'touch' || (
                ((event.timeStamp ?? 0) - this.owner.startMs <= MouseEvents.TAP_MS) &&
                Math.hypot(x - this._lastPoint[0], y - this._lastPoint[1]) <= MouseEvents.TAP_RADIUS &&
                x >= 0 && x < this._map.renderer.cssWidth && y >= 0 && y < this._map.renderer.cssHeight);
            this._pickPointer = null;
            if (validTap && event.type === 'pointerup' && event.target === canvas && !this._cameraMovedDuringDrag
                && !this._map.lensTool?.isDragged) {
                if (this.pendingDelete) commitDelete = this.pendingDelete;
                else if (this._map.selectionTool === 'none') this.pickAt(event, 'click');
            }
            this.pendingDelete = undefined;
        }
        this._map.lensTool?.release();
        const wasTouchPointer = this._activePointers.delete(event.pointerId);
        if (!this._activePointers.size) this.owner = null;
        else if (this.owner.id === event.pointerId) this.owner.id = this._activePointers.keys().next().value!;
        if (canvas.hasPointerCapture?.(event.pointerId)) {
            canvas.releasePointerCapture(event.pointerId);
        }

        if (wasTouchPointer) {
            if (this._activePointers.size >= 2) {
                this.resetPair(this._getGesture());
            } else if (this._activePointers.size === 1) {
                this._lastPoint = Array.from(this._activePointers.values())[0];
                this.resetPair(null);
                this._status = MouseStatus.DRAG;
            } else {
                this.resetPair(null);
                this._status = MouseStatus.IDLE;
                if (this._cameraMovedDuringDrag) {
                    this._cameraMovedDuringDrag = false;
                    this._map.emitCameraEvent('end', 'pointer');
                }
            }

            event.preventDefault();
            event.stopPropagation();
            // Removing the last selection can change the tool and cancel navigation.
            commitDelete?.(event);
            return;
        }

        if (this._status !== MouseStatus.DRAG) return;

        event.preventDefault();
        event.stopPropagation();
        this._status = MouseStatus.IDLE;
        if (this._cameraMovedDuringDrag) {
            this._cameraMovedDuringDrag = false;
            this._map.emitCameraEvent('end', 'pointer');
        }
    }

    /**
     * Applies scroll-wheel zoom centered on the pointer position.
     *
     * The wheel position is converted into normalized canvas coordinates so
     * zooming can be anchored to the current pointer location.
     *
     * @param event Wheel event raised over the canvas.
     * @returns Updates the camera zoom and suppresses the browser's default scroll handling.
     */
    mouseWheel(event: WheelEvent) {
        if (this.owner) { event.preventDefault(); return; }
        this.endHover();
        event.preventDefault();
        event.stopPropagation();

        const [px, py] = this._getPoint(event);
        const x = px / this._map.renderer.cssWidth;
        const y = 1.0 - py / this._map.renderer.cssHeight;

        if (this._wheelEndTimer === null) {
            this._map.emitCameraEvent('start', 'pointer');
        } else {
            clearTimeout(this._wheelEndTimer);
        }
        this._map.camera.zoom(event.deltaY * 0.01, x, y);
        this._map.emitCameraEvent('move', 'pointer');
        this._wheelEndTimer = setTimeout(() => {
            this._wheelEndTimer = null;
            this._map.emitCameraEvent('end', 'pointer');
        }, MouseEvents.WHEEL_END_DELAY_MS);
    }

    /**
     * Triggers picking on double click for the currently active pick-enabled layer.
     *
     * If no active picking layer is available, or the active layer is not
     * currently configured for picking, the event is ignored after its default
     * browser behavior is suppressed.
     *
     * @param event Mouse event raised on double click.
     * @returns Stores the canvas-relative click position on the active picking layer when picking is enabled,
     * and requests the frame whose picking pass resolves it.
     */
    mouseDoubleClick(event: MouseEvent) {
        event.preventDefault();
        event.stopPropagation();

        if (this.pickOn === 'tap-or-double-click' && this.lastPressWasTouch) return;
        this.pickAt(event, 'double-click');
    }

    private pickAt(event: MouseEvent, gesture: MapPickGesture) {
        const [mouseX, mouseY] = this._getPoint(event);
        const activeClickLayer = this._map.activeClickLayer;
        if (activeClickLayer?.layerRenderInfo.isClick) {
            activeClickLayer.layerRenderInfo.pickedComps = [mouseX, mouseY];
            if (this.pickOn === 'both') activeClickLayer.layerRenderInfo.pickGesture = gesture;
            this._map.requestPickingFrame();
        }
    }

    /** Lock one interpretation until contact membership changes. In twist mode, pinch and twist can combine. */
    private applyPair(): void {
        const next = this._getGesture();
        const prev = this.pair;
        if (!next || !prev || Math.min(next.distance, prev.distance) < 4) {
            this.resetPair(this._getGesture());
            return;
        }
        this.mode ??= this._recognize(prev, next);
        if (!this.mode) return;
        const scale = Math.log(next.distance / prev.distance);
        const turn = MouseEvents.shortTurn(prev.angle, next.angle);
        const dx = prev.center[0] - next.center[0];
        const dy = next.center[1] - prev.center[1];
        this.pair = next;
        const first = this.firstPair;
        if (this.touchOrbit === 'twist' && !this.pinchTwist && first) {
            this.pinchTwist = this.mode === 'pinch'
                ? Math.abs(MouseEvents.shortTurn(first.angle, next.angle)) >= MouseEvents.JOIN_ANGLE
                : this.mode === 'twist' && Math.abs(Math.log(next.distance / first.distance)) >= MouseEvents.JOIN_SCALE;
        }
        const pinching = this.mode === 'pinch' || this.pinchTwist;
        const twisting = this.mode === 'twist' || this.pinchTwist;
        const { cssWidth, cssHeight } = this._map.renderer;
        if (!cssWidth || !cssHeight) return;
        if (pinching || twisting ? !(pinching && scale) && !(twisting && turn) :
            this.mode === 'pitch' ? !dy : !dx && !dy) return;
        if (!this._cameraMovedDuringDrag) {
            this._cameraMovedDuringDrag = true;
            this._map.emitCameraEvent('start', 'pointer');
        }
        // AutkMap always creates a MapCamera; its public getter exposes the shared Core type.
        const camera = this._map.camera as MapCamera;
        const x = next.center[0] / cssWidth, y = 1 - next.center[1] / cssHeight;
        if (pinching && scale) {
            // Camera.zoom moves 0.2 eye heights per unit. Bound outliers from crossing fingers.
            const delta = 5 * Math.expm1(-Math.max(-0.4, Math.min(0.4, scale)));
            camera.zoom(delta, x, y);
        }
        if (twisting && turn) camera.turnAt(turn, x, y);
        if (!pinching && !twisting) {
            if (this.mode === 'orbit' && dx) camera.yaw(dx / cssWidth);
            if (dy) camera.pitch(dy / cssHeight);
        }
        this._map.emitCameraEvent('move', 'pointer');
    }

    /** Interpret the motion between two pairs, or return `null` while it is too small to tell. */
    private _recognize(from: NonNullable<typeof this.pair>, to: NonNullable<typeof this.pair>): typeof this.mode {
        const ax = to.a[0] - from.a[0], ay = to.a[1] - from.a[1];
        const bx = to.b[0] - from.b[0], by = to.b[1] - from.b[1];
        const dx = to.center[0] - from.center[0], dy = to.center[1] - from.center[1];
        const parallel = ax * bx + ay * by > 0;
        const twist = this.touchOrbit === 'twist';
        if (parallel && this.touchOrbit === 'centroid' && Math.hypot(dx, dy) >= MouseEvents.PARALLEL_PX) return 'orbit';
        if (twist && parallel && ay * by > 0 && Math.abs(dy) >= MouseEvents.PARALLEL_PX) return 'pitch';
        if (Math.abs(Math.log(to.distance / from.distance)) >= MouseEvents.SCALE_THRESHOLD) return 'pinch';
        // One finger may stay planted as the pivot. Require more turn then, since a pitch also starts with one moving finger.
        const enough = (ax || ay) && (bx || by) ? MouseEvents.ANGLE_THRESHOLD : MouseEvents.JOIN_ANGLE;
        if (twist && !parallel && Math.abs(MouseEvents.shortTurn(from.angle, to.angle)) >= enough) return 'twist';
        return null;
    }

    /** Signed angle from one direction to another, taking the short way around. */
    private static shortTurn(from: number, to: number): number {
        return Math.atan2(Math.sin(to - from), Math.cos(to - from));
    }

    private resetPair(pair: typeof this.pair): void {
        if (this.gestureFrame !== null) cancelAnimationFrame(this.gestureFrame);
        this.gestureFrame = null;
        this.mode = null;
        this.pinchTwist = false;
        this.pair = this.firstPair = pair;
    }

    private _getGesture() {
        const [a, b] = this._activePointers.values();
        if (!a || !b) return null;
        const dx = b[0] - a[0], dy = b[1] - a[1];
        return { a, b, center: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2],
            distance: Math.hypot(dx, dy), angle: Math.atan2(dy, dx) };
    }

    private endHover(): void {
        if (this.hoverTimer !== null) clearTimeout(this.hoverTimer);
        this.hoverTimer = null;
        if (this.hoverPoint) this._map.resetHover();
        this.hoverPoint = null;
        this.lastHoverAt = -Infinity;
    }

    /**
     * Computes pointer coordinates in canvas-local CSS pixels.
     *
     * The bounding box includes CSS translation and scaling applied to the canvas or
     * its ancestors. Subtract its origin and undo the scale to recover local CSS
     * pixels. This does not invert rotation, skew, or perspective.
     *
     * @param event Pointer or mouse event containing viewport coordinates.
     * @returns `[x, y]` relative to the canvas's top-left corner in local CSS pixels.
     */
    private _getPoint(event: MouseEvent): [number, number] {
        const { canvas, cssWidth, cssHeight } = this._map.renderer;
        const rect = canvas.getBoundingClientRect();
        const sx = rect.width > 0 ? cssWidth / rect.width : 1;
        const sy = rect.height > 0 ? cssHeight / rect.height : 1;
        return [(event.clientX - rect.left) * sx, (event.clientY - rect.top) * sy];
    }
}
