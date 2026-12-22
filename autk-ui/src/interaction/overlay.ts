import { bindDismissal, type DismissalOptions } from './dismissal';
import { trapFocus } from './focus';
import { bindPosition, positionAnchored, type AnchorOptions } from './position';

export interface OverlayOptions extends AnchorOptions {
  element: HTMLElement;
  anchor?: HTMLElement;
  /** Use a trigger for dismissal and focus return without positioning against it. */
  trigger?: HTMLElement;
  open?: boolean;
  topLayer?: boolean;
  modal?: boolean;
  dismiss?: Pick<DismissalOptions, 'outside' | 'escape' | 'scoped'>;
  focus?: { trap?: boolean; initial?: HTMLElement | false; restore?: boolean; container?: HTMLElement };
  /** Override hidden for a control that owns its transitions, such as a drawer. */
  setVisible?: (visible: boolean) => void;
  onOpenChange?: (open: boolean) => void;
}

interface Layer {
  element: HTMLElement;
  parent?: Layer;
  modal: boolean;
  close(): void;
}
interface Stack {
  layers: Layer[];
  isolated: HTMLElement[];
}
const stacks = new WeakMap<Document, Stack>();

/** Keep only the path to the active modal interactive, restoring previously inert siblings exactly. */
function isolate(stack: Stack) {
  for (const sibling of stack.isolated) sibling.inert = false;
  stack.isolated.length = 0;
  const modal = [...stack.layers].reverse().find((layer) => layer.modal);
  let child = modal?.element;
  while (child?.parentElement && child !== child.ownerDocument?.body) {
    for (const sibling of Array.from(child.parentElement.children)) {
      if (sibling !== child && 'inert' in sibling && !sibling.inert) {
        (sibling as HTMLElement).inert = true;
        stack.isolated.push(sibling as HTMLElement);
      }
    }
    child = child.parentElement;
  }
}

/** A shared lifetime for floating content. The caller supplies markup and semantics. */
export function bindOverlay(options: OverlayOptions) {
  const { element, anchor, focus, dismiss } = options;
  const trigger = options.trigger ?? anchor;
  const doc = element.ownerDocument ?? document;
  const stack: Stack = stacks.get(doc) ?? { layers: [], isolated: [] };
  stacks.set(doc, stack);
  const native = options.topLayer && typeof element.showPopover === 'function';
  const originalPopover = element.getAttribute('popover');
  const originalPosition = {
    left: element.style.left,
    top: element.style.top,
    right: element.style.right,
    bottom: element.style.bottom,
    position: element.style.position,
    margin: element.style.margin,
  };
  const visible =
    options.setVisible ??
    ((show: boolean) => {
      element.hidden = !show;
    });
  let disposed = false;
  let release: (() => void) | undefined;

  function reposition() {
    if (release && anchor?.isConnected && element.isConnected) positionAnchored(element, anchor, options);
  }

  function setOpen(open: boolean, notify = true) {
    if (disposed || open === Boolean(release)) return;
    if (!open) {
      const cleanup = release;
      release = undefined;
      cleanup?.();
      visible(false);
    } else {
      const active = doc.activeElement as HTMLElement | null;
      // Programmatic opening of a sibling drawer can leave focus in a different drawer.
      // Only a modal without a trigger derives its owner from focus.
      const origin = trigger ?? (options.modal ? active : null);
      const parent = [...stack.layers]
        .reverse()
        .find((item) => item.element.contains(element) || (origin && item.element.contains(origin)));
      const layer: Layer = { element, parent, modal: options.modal ?? false, close: () => setOpen(false) };
      const previousZ = element.style.zIndex;
      const previousTab = element.getAttribute('tabindex');
      // A drawer must handle local key events immediately after insertion. A detached
      // modal should never intercept events or isolate content in the host document.
      if (dismiss?.scoped) stack.layers.push(layer);
      if (native) element.popover = 'manual';
      if (native && anchor)
        Object.assign(element.style, { position: 'fixed', margin: '0', right: 'auto', bottom: 'auto' });
      visible(true);
      const listen = () =>
        bindDismissal(element, {
          anchor: trigger,
          outside: !options.modal,
          ...dismiss,
          dismiss: () => setOpen(false),
        });
      let off = dismiss?.scoped ? listen() : undefined;
      let stopPosition: (() => void) | undefined;
      let restore: (() => void) | undefined;
      let observer: MutationObserver | undefined;
      let size: ResizeObserver | undefined;
      function cleanup() {
        for (const child of [...stack.layers].reverse()) if (child.parent === layer) child.close();
        const top = stack.layers.at(-1) === layer;
        const index = stack.layers.indexOf(layer);
        if (index >= 0) stack.layers.splice(index, 1);
        off?.();
        observer?.disconnect();
        size?.disconnect();
        stopPosition?.();
        if (native && element.matches(':popover-open')) element.hidePopover();
        if (layer.modal) isolate(stack);
        if (restore) restore();
        else if (top && focus?.restore !== false && element.contains(doc.activeElement)) {
          const target = trigger ?? active;
          if (target?.isConnected) target.focus?.();
        }
        if (previousTab == null) element.removeAttribute('tabindex');
        element.style.zIndex = previousZ;
        if (anchor) Object.assign(element.style, originalPosition);
        if (native) {
          if (originalPopover === null) element.removeAttribute('popover');
          else element.setAttribute('popover', originalPopover);
        }
      }
      release = cleanup;

      function mount() {
        if (release !== cleanup || !element.isConnected) return;
        observer?.disconnect();
        const previous = stack.layers.at(-1);
        if (!dismiss?.scoped) {
          stack.layers.push(layer);
          off = listen();
        }
        const win = doc.defaultView;
        if (previous && win && !dismiss?.scoped) {
          const z = (node: HTMLElement) => Number.parseInt(win.getComputedStyle(node).zIndex) || 0;
          element.style.zIndex = String(Math.max(z(element), z(previous.element) + 1));
        }
        if (layer.modal) isolate(stack);
        if (anchor && win?.getComputedStyle(element).position === 'static') element.style.position = 'absolute';
        if (native) element.showPopover();
        if (anchor) stopPosition = bindPosition(element, anchor, options);
        const check = () => {
          if (
            !element.isConnected ||
            (anchor &&
              (!anchor.isConnected ||
                !anchor.getClientRects().length ||
                win?.getComputedStyle(anchor).visibility === 'hidden'))
          )
            setOpen(false);
        };
        if (win) {
          observer = new win.MutationObserver(() => {
            check();
            if (release === cleanup && layer.modal) isolate(stack);
          });
          // Only observe the two ancestor paths. Updates in unrelated charts must not trigger layout reads.
          for (let node = element.parentElement; node; node = node.parentElement) {
            observer.observe(node, { childList: true });
          }
          if (anchor) {
            size = new win.ResizeObserver(check);
            size.observe(anchor);
            for (let node: HTMLElement | null = anchor; node; node = node.parentElement) {
              observer.observe(node, {
                attributes: true,
                attributeFilter: ['hidden', 'class', 'style', 'open'],
                childList: true,
              });
            }
          }
        }
        if (focus?.trap ?? layer.modal) {
          restore = trapFocus(focus?.container ?? element, focus?.initial || undefined, { restore: focus?.restore });
        } else if (focus?.initial !== false) {
          if (!focus?.initial && previousTab == null && element.tabIndex < 0) element.setAttribute('tabindex', '-1');
          (focus?.initial ?? element).focus();
        }
      }
      if (element.isConnected) mount();
      else if (doc.defaultView) {
        observer = new doc.defaultView.MutationObserver(mount);
        observer.observe(doc.documentElement, { childList: true, subtree: true });
      }
    }
    if (notify) options.onOpenChange?.(open);
  }

  visible(false);
  if (options.open) setOpen(true, false);
  return {
    isOpen: () => Boolean(release),
    setOpen,
    reposition,
    open: () => setOpen(true),
    close: () => setOpen(false),
    toggle: () => setOpen(!release),
    dispose() {
      setOpen(false, false);
      disposed = true;
    },
  };
}
