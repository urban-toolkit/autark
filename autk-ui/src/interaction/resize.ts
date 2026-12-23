export interface ResizeOptions {
  label: string;
  /** The edge being dragged. Values and snap points are in pixels. */
  edge: 'top' | 'bottom' | 'left' | 'right';
  bounds(): { min: number; max: number; value: number; snapPoints?: readonly number[] };
  onResize(value: number): void;
  step?: number;
}

/** Bind a dedicated handle. The caller owns the size and can refresh the accessible value with sync(). */
export function bindResize(handle: HTMLElement, options: ResizeOptions) {
  const { edge, bounds, onResize, step = 16 } = options;
  const horizontal = edge === 'top' || edge === 'bottom';
  const sign = edge === 'top' || edge === 'left' ? -1 : 1;
  const coordinate = (event: PointerEvent) => (horizontal ? event.clientY : event.clientX);
  const keys = horizontal ? ['ArrowUp', 'ArrowDown'] : ['ArrowLeft', 'ArrowRight'];
  const events = new AbortController();
  const { signal } = events;
  const names = [
    'role',
    'aria-label',
    'aria-orientation',
    'aria-valuemin',
    'aria-valuemax',
    'aria-valuenow',
    'tabindex',
  ];
  const saved = names.map((name) => handle.getAttribute(name));
  const touch = handle.style.touchAction;
  handle.style.touchAction = 'none';
  handle.tabIndex = 0;
  handle.setAttribute('role', 'separator');
  handle.setAttribute('aria-label', options.label);
  handle.setAttribute('aria-orientation', horizontal ? 'horizontal' : 'vertical');
  function sync() {
    const { min, max, value } = bounds();
    handle.setAttribute('aria-valuemin', String(Math.round(min)));
    handle.setAttribute('aria-valuemax', String(Math.round(max)));
    handle.setAttribute('aria-valuenow', String(Math.round(value)));
  }
  function resize(next: number) {
    const { min, max } = bounds();
    onResize(Math.max(min, Math.min(max, next)));
    sync();
  }
  function advance(direction: number, wrap = false) {
    const { value, snapPoints } = bounds();
    if (!snapPoints?.length) return resize(value + direction * step);
    const next =
      direction > 0 ? snapPoints.find((n) => n > value + 0.5) : [...snapPoints].reverse().find((n) => n < value - 0.5);
    resize(next ?? (direction > 0 && !wrap ? snapPoints[snapPoints.length - 1] : snapPoints[0]));
  }
  handle.addEventListener(
    'keydown',
    (event) => {
      if (event.key === 'Home') resize(bounds().min);
      else if (event.key === 'End') resize(bounds().max);
      else if (keys.includes(event.key)) advance(event.key === keys[0] ? -sign : sign);
      else if (event.key === 'Enter' && bounds().snapPoints?.length) advance(1, true);
      else return;
      event.preventDefault();
      event.stopPropagation();
    },
    { signal },
  );
  let drag: { id: number; origin: number; size: number; moved: boolean } | undefined;
  handle.addEventListener(
    'pointerdown',
    (event) => {
      if (event.button !== 0 || drag) return;
      handle.setPointerCapture(event.pointerId);
      drag = { id: event.pointerId, origin: coordinate(event), size: bounds().value, moved: false };
    },
    { signal },
  );
  function move(event: PointerEvent) {
    if (!drag || drag.id !== event.pointerId) return;
    const delta = coordinate(event) - drag.origin;
    if (Math.abs(delta) < 3 && !drag.moved) return;
    drag.moved = true;
    resize(drag.size + sign * delta);
  }
  handle.addEventListener('pointermove', move, { signal });
  function cancel() {
    if (!drag) return;
    const { id, size } = drag;
    drag = undefined;
    if (handle.hasPointerCapture(id)) handle.releasePointerCapture(id);
    resize(size);
  }
  handle.addEventListener('pointercancel', cancel, { signal });
  handle.addEventListener('lostpointercapture', cancel, { signal });
  handle.addEventListener(
    'pointerup',
    (event) => {
      if (!drag || drag.id !== event.pointerId) return;
      // A fast gesture can end before the last coalesced pointermove.
      move(event);
      const { moved } = drag;
      drag = undefined;
      const { value, snapPoints } = bounds();
      if (!snapPoints?.length) return;
      if (!moved) advance(1, true);
      else resize(snapPoints.reduce((a, b) => (Math.abs(b - value) < Math.abs(a - value) ? b : a)));
    },
    { signal },
  );
  sync();
  return {
    sync,
    dispose() {
      if (signal.aborted) return;
      events.abort();
      cancel();
      handle.style.touchAction = touch;
      names.forEach((name, i) =>
        saved[i] === null ? handle.removeAttribute(name) : handle.setAttribute(name, saved[i]!),
      );
    },
  };
}
