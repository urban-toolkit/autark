/** A measured span in pixels. Snap fractions refer to the whole available span. */
export interface SizeRange {
  available: number;
  min: number;
  max: number;
  value: number;
}

export interface SizeOptions {
  initialSize?: number;
  initialSnap?: number;
  initiallyCollapsed?: boolean;
  snapPoints?: readonly number[];
  onCollapsedChange?: (collapsed: boolean) => void;
  onSizeChange?: (pixels: number) => void;
}

/** Remember a user's preferred size across temporary constraints, collapse and restoration. */
export function sizeState(options: SizeOptions = {}) {
  const stops = options.snapPoints;
  if (stops?.some((s, i) => !(s > 0 && s <= 1) || (i > 0 && s <= stops[i - 1])))
    throw new RangeError('Expected increasing snap fractions in (0, 1]');
  let collapsed = options.initiallyCollapsed ?? false;
  let preferred = options.initialSize;
  if (preferred !== undefined && (!Number.isFinite(preferred) || preferred < 0))
    throw new RangeError('Expected a nonnegative initial size');
  let fraction = options.initialSnap;
  if (fraction !== undefined && !stops?.includes(fraction)) throw new RangeError('Unknown initial snap point');

  function setCollapsed(next: boolean) {
    if (collapsed === next) return;
    collapsed = next;
    options.onCollapsedChange?.(next);
  }

  function bounds({ available, min, max, value }: SizeRange) {
    if (![available, min, value].every(Number.isFinite) || available < 0 || min < 0 || !(max >= min))
      throw new RangeError('Expected a finite available span and valid size limits');
    const clamp = (n: number) => Math.max(min, Math.min(max, n));
    const snapPoints = stops?.map((n) => clamp(available * n));
    const desired = fraction === undefined ? (preferred ?? value) : fraction * available;
    return { min, max, value: clamp(desired), snapPoints };
  }

  function resize(pixels: number, range: SizeRange) {
    if (!Number.isFinite(pixels)) throw new RangeError('Expected a finite size');
    const { min, max, snapPoints, value } = bounds(range);
    preferred = Math.max(min, Math.min(max, pixels));
    const snap = snapPoints?.indexOf(preferred) ?? -1;
    fraction = snap < 0 ? undefined : stops![snap];
    if (value !== preferred) options.onSizeChange?.(preferred);
  }

  return {
    bounds,
    resize,
    /** Restore a pixel preference without clamping it to a temporarily small container. */
    restore(pixels?: number) {
      if (pixels !== undefined && (!Number.isFinite(pixels) || pixels < 0))
        throw new RangeError('Expected a nonnegative pixel size');
      preferred = pixels;
      fraction = undefined;
    },
    snap: () => fraction,
    isCollapsed: () => collapsed,
    setCollapsed,
    collapse: () => setCollapsed(true),
    expand: () => setCollapsed(false),
    toggle: () => setCollapsed(!collapsed),
  };
}
