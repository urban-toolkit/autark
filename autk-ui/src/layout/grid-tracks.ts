import { sizeState, type SizeRange } from '../interaction/sizing';
import type { ResizeOptions } from '../interaction/resize';
import type { GridRegionSettings } from './grid-region';
import type { GridTemplate } from './responsive';

type Axis = 'columns' | 'rows';
interface Limits {
  min: number;
  max: number;
}

export interface RegionTrack {
  axis: Axis;
  index: number;
  edge: ResizeOptions['edge'];
  settings: GridRegionSettings;
  state: ReturnType<typeof sizeState>;
  range: SizeRange;
}

interface Flexible extends Limits {
  index: number;
  weight: number;
}

interface AxisPlan {
  axis: Axis;
  tracks: string[];
  controls: RegionTrack[];
  flexible: Flexible[];
}

function limits(options: GridRegionSettings, fallback: number) {
  const { minSize, maxSize } = options;
  for (const value of [minSize, maxSize]) {
    if (value !== undefined && (!Number.isFinite(value) || value < 0))
      throw new RangeError('Expected a nonnegative region size');
  }
  if ((minSize ?? 0) > (maxSize ?? Infinity)) throw new RangeError('Invalid region size range');
  const max = maxSize ?? Infinity;
  return { min: Math.min(minSize ?? fallback, max), max };
}

/** A spanning header may cross a column, but two independent panes cannot own the same track. */
function occupants(lines: string[][], index: number) {
  const names = new Set<string>();
  for (const line of lines) {
    const name = line[index];
    if (!/^\.+$/.test(name) && line.indexOf(name) === line.lastIndexOf(name)) names.add(name);
  }
  return [...names];
}

export function regionTracks(source: GridTemplate, cells: string[][], settings: Map<string, GridRegionSettings>) {
  const controls = new Map<string, RegionTrack>();
  const axes: AxisPlan[] = [];
  const visible = new Set(cells.flat());
  for (const name of Object.keys(source.snapPoints ?? {})) {
    if (!settings.get(name)?.resizable || !visible.has(name))
      throw new RangeError('Expected a visible resizable grid region for ' + name);
  }
  const interactive = new Map<string, GridRegionSettings>();
  for (const [name, config] of settings) {
    if (!visible.has(name)) continue;
    limits(config, 0);
    if (config.snapPoints && !config.resizable) throw new RangeError('Snap points require a resizable region');
    if (config.initiallyCollapsed && !config.collapsible) throw new RangeError('Expected a collapsible region');
    if (config.resizable || config.collapsible) interactive.set(name, config);
  }

  for (const axis of ['columns', 'rows'] as const) {
    if (controls.size === interactive.size) break;
    const lines = axis === 'columns' ? cells : cells[0].map((_, i) => cells.map((row) => row[i]));
    if (lines[0].length < 2) continue;
    const members = lines[0].map((_, i) => occupants(lines, i));
    const owners = members.map((names) => (names.length === 1 ? names[0] : undefined));
    if (!owners.some((name) => name && interactive.has(name) && !controls.has(name))) continue;
    const raw = source[axis];
    const tracks = typeof raw === 'string' ? raw.trim().split(/\s+/) : raw ? [...raw] : lines[0].map(() => '1fr');
    if (tracks.length !== lines[0].length || tracks.some((s) => /repeat\(/.test(s)))
      throw new RangeError('Use one explicit track per interactive grid ' + axis.slice(0, -1));
    const plan: AxisPlan = { axis, tracks, controls: [], flexible: [] };
    owners.forEach((name, index) => {
      const config = name && !controls.has(name) ? interactive.get(name) : undefined;
      if (name && config) {
        const track: RegionTrack = {
          axis,
          index,
          edge: axis === 'columns' ? (index ? 'left' : 'right') : index ? 'top' : 'bottom',
          settings: config,
          state: sizeState({
            initialSize: config.initialSize,
            initialSnap: config.initialSnap,
            initiallyCollapsed: config.initiallyCollapsed,
            snapPoints: source.snapPoints?.[name] ?? config.snapPoints,
          }),
          range: { min: 0, max: 0, available: 0, value: 0 },
        };
        controls.set(name, track);
        plan.controls.push(track);
      } else {
        const weight = tracks[index].match(/([\d.]+)fr\s*\)?$/);
        if (weight && Number(weight[1]) > 0) {
          // A map and its legend can share a column. Both still constrain its width.
          const bounds = members[index].map((id) => limits(settings.get(id) ?? {}, 48));
          const min = bounds.length ? Math.max(...bounds.map((b) => b.min)) : 48;
          const max = Math.min(...bounds.map((b) => b.max));
          plan.flexible.push({ index, weight: Number(weight[1]), min, max: Math.max(min, max) });
        }
      }
    });
    if (!plan.flexible.length) throw new RangeError('An interactive grid needs a flexible neighboring track');
    axes.push(plan);
  }
  for (const name of interactive.keys()) {
    if (!controls.has(name)) throw new RangeError('Expected an independent grid row or column for ' + name);
  }
  return { controls, axes };
}

interface Allocation extends Limits {
  index: number;
  weight: number;
  value: number;
}

const sum = (items: Allocation[]) => items.reduce((n, item) => n + item.value, 0);

/** Redistribute only the excess or deficit. Stop as each track reaches its limit. */
function fit(items: Allocation[], target: number) {
  let difference = target - sum(items);
  for (let pass = 0; pass < items.length && Math.abs(difference) > 0.01; pass++) {
    const free = items.filter((item) => (difference > 0 ? item.value < item.max : item.value > item.min));
    const weights = free.reduce((n, item) => n + item.weight, 0);
    if (!weights) break;
    for (const item of free) {
      item.value = Math.min(item.max, Math.max(item.min, item.value + (difference * item.weight) / weights));
    }
    difference = target - sum(items);
  }
}

const pixels = (s: string) => parseFloat(s) || 0;

/** Measure fixed tracks with CSS, then share the remainder between the interactive and flexible tracks. */
export function arrangeAxis(host: HTMLElement, plan: AxisPlan) {
  const { axis, tracks, controls } = plan;
  const horizontal = axis === 'columns';
  const property = '--autk-grid-' + axis;
  // Ask the browser for the full intrinsic size, including the region heading and grip.
  const natural = [...tracks];
  for (const { index, settings } of controls) if (settings.fitContent) natural[index] = 'max-content';
  host.style.setProperty(property, natural.join(' '));
  const style = getComputedStyle(host);
  const measured = (horizontal ? style.gridTemplateColumns : style.gridTemplateRows).split(' ').map(pixels);
  const gap = pixels(horizontal ? style.columnGap : style.rowGap);
  const inner = horizontal
    ? host.clientWidth - pixels(style.paddingLeft) - pixels(style.paddingRight)
    : host.clientHeight - pixels(style.paddingTop) - pixels(style.paddingBottom);
  const managed = new Set([...controls, ...plan.flexible].map((t) => t.index));
  const fixed = measured.reduce((n, v, i) => (managed.has(i) ? n : n + v), 0);
  const room = Math.max(0, inner - fixed - gap * (tracks.length - 1));
  const collapsed = pixels(style.getPropertyValue('--autk-control-lg')) || 40;
  const handle = pixels(style.getPropertyValue('--autk-control-sm')) || 28;
  const panes = controls.map(({ index, state, settings, range }) => {
    const bounds = limits(settings, 96);
    const minimum = horizontal ? handle : (settings.title ? collapsed : 0) + (settings.resizable ? handle : 0);
    const min = state.isCollapsed() ? collapsed : Math.max(minimum, bounds.min);
    const max = state.isCollapsed() ? collapsed : Math.max(min, bounds.max);
    const available = Math.max(0, room - controls.reduce((n, t) => (t.index === index ? n : n + t.range.value), 0));
    const value = state.bounds({ min, max, available, value: measured[index] ?? range.value }).value;
    return { index, min, max, value, weight: 1 };
  });
  const flexible = plan.flexible.map((t) => ({ ...t, value: t.min }));
  const reserve = sum(flexible);
  const ceiling = flexible.reduce((n, t) => n + t.max, 0);
  fit(panes, Math.max(room - ceiling, Math.min(room - reserve, sum(panes))));
  // In short hosts compress open panes first, keeping the controls reachable.
  if (sum(panes) + reserve > room + 0.01) {
    panes.forEach((pane, i) => {
      const settings = controls[i].settings;
      const floor = !horizontal && settings.title ? collapsed + (settings.resizable ? handle : 0) : 48;
      pane.min = Math.min(pane.min, floor);
    });
    fit(panes, room - reserve);
    if (sum(panes) + reserve > room + 0.01) for (const t of flexible) t.min = 0;
  }
  const remaining = Math.max(0, room - sum(panes));
  const weights = flexible.reduce((n, t) => n + t.weight, 0);
  for (const t of flexible) t.value = Math.max(t.min, Math.min(t.max, (remaining * t.weight) / weights));
  fit(flexible, remaining);
  const result = [...tracks];
  for (const t of [...panes, ...flexible]) result[t.index] = t.value + 'px';
  host.style.setProperty(property, result.join(' '));
  controls.forEach((control, i) => {
    const { value, min, max } = panes[i];
    const available = remaining + value;
    control.range = {
      available,
      value,
      min: Math.min(value, Math.max(min, available - ceiling)),
      max: Math.max(value, Math.min(max, available - reserve)),
    };
  });
}
