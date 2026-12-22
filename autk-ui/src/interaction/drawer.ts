import { observeContainer, validateSize } from '../layout/responsive';
import { sizeState } from './sizing';
import { bindResize } from './resize';
import { bindOverlay } from './overlay';
import { contentSizes, type ContentSizing } from './content-sizing';

export interface DrawerSize {
  width?: number;
  height?: number;
}

export interface DrawerBindingOptions extends ContentSizing {
  element: HTMLElement;
  closeButton: HTMLButtonElement;
  trigger?: HTMLButtonElement;
  open?: boolean;
  /** Switch to a bottom sheet in narrow portrait hosts. Heights are fractions of the host. */
  adaptive?: boolean | { below?: number; container?: HTMLElement; snapPoints?: readonly number[]; initial?: number };
  /** Allow resizing the drawer from its inner edge in side mode. */
  resizable?: boolean;
  /** Fit side drawers by default. With resizable, dragging the bottom sets a preferred height for this view. */
  fitContent?: boolean;
  /** Side drawer preferences after an explicit resize or reset. Omitted axes use the default size. */
  onResize?: (size: DrawerSize) => void;
  /** User-requested side width or sheet height, in pixels. */
  onSizeChange?: (pixels: number) => void;
  /** Enable scoped Escape dismissal, optionally deferring to another active tool. */
  escape?: boolean | (() => boolean);
  onOpenChange?: (open: boolean) => void;
}

let drawerId = 0;

function adaptDrawer(options: DrawerBindingOptions, side: ReturnType<typeof sizeState>, change: (width?: number) => void) {
  if (!options.adaptive && !options.resizable) return { restore() {}, dispose() {} };
  const { element } = options;
  const config = typeof options.adaptive === 'object' ? options.adaptive : {};
  const {
    below = 680,
    snapPoints = [0.22, 0.45, 0.85],
    initial = snapPoints[Math.floor(snapPoints.length / 2)],
  } = config;
  validateSize(below);
  if (!snapPoints.includes(initial)) throw new RangeError('Expected a sheet stop for the initial height');
  const bottom = sizeState({ snapPoints, onSizeChange: options.onSizeChange });
  const handle = element.ownerDocument.createElement('div');
  handle.className = 'autk-resize-handle';
  element.prepend(handle);
  let width = 0,
    height = 0;
  let resizedSide = false;
  let sheet: boolean | undefined;
  let resize: ReturnType<typeof bindResize> | undefined;
  const original = element.style.getPropertyValue('--autk-drawer-width');
  const sheetRange = () => ({
    available: height,
    min: height * snapPoints[0],
    max: height * snapPoints[snapPoints.length - 1],
    value: height * initial,
  });
  const sideRange = () => {
    const max = Math.max(1, width - 20);
    return { available: width, min: Math.min(240, max), max, value: element.offsetWidth || 360 };
  };
  const paint = () => {
    element.style.setProperty('--autk-sheet-height', Math.round(bottom.bounds(sheetRange()).value) + 'px');
    element.style.setProperty(
      '--autk-drawer-width',
      !sheet && resizedSide ? side.bounds(sideRange()).value + 'px' : original,
    );
  };
  const stop = observeContainer(element, config.container, (host) => {
    if (!host.width) return;
    width = host.width;
    // An absolutely positioned drawer may be its parent's only child.
    height = host.height || element.ownerDocument.documentElement.clientHeight;
    const next = !!options.adaptive && width < below && height >= width;
    if (sheet !== next) {
      resize?.dispose();
      resize = undefined;
      sheet = next;
      element.toggleAttribute('data-sheet', sheet);
      const edge = sheet ? 'top' : element.dataset.side === 'left' ? 'right' : 'left';
      handle.dataset.edge = edge;
      handle.title = sheet ? '' : 'Double-click or press Enter to reset width';
      handle.hidden = !sheet && !options.resizable;
      if (!handle.hidden)
        resize = bindResize(handle, {
          edge,
          bounds: () => (sheet ? bottom.bounds(sheetRange()) : side.bounds(sideRange())),
          label: 'Resize ' + (element.getAttribute('aria-label') || 'panel'),
          onResize(value) {
            if (sheet) bottom.resize(value, sheetRange());
            else {
              resizedSide = true;
              side.resize(value, sideRange());
              change(value);
            }
            paint();
          },
        });
    }
    paint();
    resize?.sync();
  });
  const sizes = new ResizeObserver(() => resize?.sync());
  sizes.observe(element);
  function restore(width?: number) {
    side.restore(width);
    resizedSide = width !== undefined;
    paint();
    resize?.sync();
  }
  function resetWidth() {
    if (sheet || !options.resizable) return;
    restore();
    change();
  }
  handle.addEventListener('dblclick', resetWidth);
  handle.addEventListener('keydown', event => {
    if (!sheet && event.key === 'Enter') {
      event.preventDefault();
      resetWidth();
    }
  });
  return {
    restore,
    dispose() {
      stop();
      sizes.disconnect();
      resize?.dispose();
      handle.remove();
      element.removeAttribute('data-sheet');
      element.style.removeProperty('--autk-sheet-height');
      element.style.setProperty('--autk-drawer-width', original);
    },
  };
}

/** CSS limits the natural or requested height to the available track. */
function fitDrawer({ element, fitContent, resizable }: DrawerBindingOptions, change: (height?: number) => void) {
  if (fitContent === false) return { reset() {}, setHeight() {}, dispose() {} };
  const previous = element.getAttribute('data-fit-content');
  element.setAttribute('data-fit-content', '');
  function restore() {
    if (previous === null) element.removeAttribute('data-fit-content');
    else element.setAttribute('data-fit-content', previous);
  }
  if (!resizable) return { reset() {}, setHeight() {}, dispose: restore };
  const original = element.style.maxHeight;
  // An explicit height cap and the user's preference both yield to the available track.
  if (original) {
    element.style.setProperty('--autk-drawer-max', original);
    element.style.removeProperty('max-height');
  }
  const handle = element.ownerDocument.createElement('div');
  handle.className = 'autk-resize-handle';
  handle.dataset.edge = 'bottom';
  handle.title = 'Double-click or press Enter to fit content';
  function setHeight(value?: number) {
    element.style.setProperty('--autk-drawer-height', value === undefined ? '' : value + 'px');
    resize.sync();
  }
  const reset = () => {
    setHeight();
    change();
  };
  element.append(handle);
  const resize = bindResize(handle, {
    edge: 'bottom',
    label: 'Resize height. Press Enter to fit content',
    bounds() {
      const max = element.parentElement?.clientHeight || element.ownerDocument.documentElement.clientHeight;
      return { min: Math.min(160, max), max, value: Math.min(max, Math.max(160, element.offsetHeight)) };
    },
    onResize(value) {
      setHeight(value);
      change(value);
    },
  });
  handle.addEventListener('dblclick', reset);
  handle.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      reset();
    }
  });
  const observer = new ResizeObserver(resize.sync);
  observer.observe(element);
  return {
    reset,
    setHeight,
    dispose() {
      observer.disconnect();
      resize.dispose();
      handle.remove();
      restore();
      element.style.removeProperty('--autk-drawer-height');
      element.style.removeProperty('--autk-drawer-max');
      element.style.maxHeight = original;
    },
  };
}

/** Bind an existing nonmodal drawer without moving its content. */
export function bindDrawer(options: DrawerBindingOptions) {
  const { element, closeButton, trigger } = options;
  const side = sizeState({
    onSizeChange: options.onSizeChange,
    onCollapsedChange(collapsed) {
      element.setAttribute('data-open', String(!collapsed));
      element.setAttribute('aria-hidden', String(collapsed));
      element.inert = collapsed;
      trigger?.setAttribute('aria-expanded', String(!collapsed));
    },
  });
  let preferred: DrawerSize = {};
  const sizes = contentSizes(options);
  function change(axis: keyof DrawerSize, value?: number) {
    if (value === undefined) delete preferred[axis];
    else preferred[axis] = value;
    if (axis === 'width') sizes.saveWidth(value);
    else sizes.saveHeight(value);
    options.onResize?.({ ...preferred });
  }
  const layout = adaptDrawer(options, side, width => change('width', width));
  const fit = fitDrawer(options, height => change('height', height));
  const width = options.resizable ? sizes.width() : undefined;
  if (width !== undefined) {
    preferred.width = width;
    layout.restore(width);
  }
  const stopSizing = options.resizable && options.fitContent !== false
    ? sizes.bind(element, height => {
        preferred.height = height;
        fit.setHeight(height);
      })
    : undefined;
  const events = new AbortController();
  const { signal } = events;
  const controls = trigger?.getAttribute('aria-controls');
  const expanded = trigger?.getAttribute('aria-expanded');
  const hadTriggerClass = trigger?.classList.contains('autk-drawer-trigger');
  if (trigger) {
    element.id ||= 'autk-drawer-' + ++drawerId;
    trigger.classList.add('autk-drawer-trigger');
    trigger.setAttribute('aria-controls', element.id);
  }
  const binding = bindOverlay({
    element,
    trigger,
    open: options.open,
    onOpenChange: options.onOpenChange,
    focus: { initial: false },
    dismiss: { scoped: true, escape: options.escape ?? false, outside: false },
    setVisible: (open) => side.setCollapsed(!open),
  });
  closeButton.addEventListener('click', binding.close, { signal });
  trigger?.addEventListener('click', binding.toggle, { signal });
  return {
    ...binding,
    fitContent: fit.reset,
    /** Apply saved preferences silently. Omitted dimensions revert to automatic sizing. */
    restoreSize(size: DrawerSize = {}) {
      validateSize(size.width);
      validateSize(size.height);
      preferred = { ...size };
      layout.restore(size.width);
      fit.setHeight(size.height);
    },
    dispose() {
      if (signal.aborted) return;
      events.abort();
      stopSizing?.();
      binding.dispose();
      fit.dispose();
      layout.dispose();
      if (!hadTriggerClass) trigger?.classList.remove('autk-drawer-trigger');
      if (controls == null) trigger?.removeAttribute('aria-controls');
      else trigger?.setAttribute('aria-controls', controls);
      if (expanded == null) trigger?.removeAttribute('aria-expanded');
      else trigger?.setAttribute('aria-expanded', expanded);
    },
  };
}
