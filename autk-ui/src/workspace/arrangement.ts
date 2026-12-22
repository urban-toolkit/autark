import { type LayoutChild, node } from '../layout/composition';
import type { GridRegionController, GridRegionOptions } from '../layout/grid-region';
import { validateSize } from '../layout/responsive';
import type { ContentSizing } from '../interaction/content-sizing';

export const desktopPlaces = ['background', 'left', 'right', 'top', 'bottom'] as const;
export const mobilePlaces = ['background', 'pinned', 'inspector'] as const;
export type DesktopPlacement = (typeof desktopPlaces)[number];
export type MobilePlacement = (typeof mobilePlaces)[number];
export type WorkspacePlacement = DesktopPlacement | MobilePlacement;
export type WorkspaceMode = 'desktop' | 'mobile';
export interface WorkspacePanel {
  content: LayoutChild;
  label?: string;
  desktop: DesktopPlacement;
  mobile?: MobilePlacement;
  /** Enable the menu or restrict which destinations the application and user may choose. */
  movable?: boolean | { desktop?: readonly DesktopPlacement[]; mobile?: readonly MobilePlacement[] };
}
export interface WorkspaceRegion extends Omit<GridRegionOptions, 'content'> {
  behavior?: 'dock' | 'overlay';
  width?: number;
  height?: number;
  arrangement?: 'stack' | 'row' | 'grid';
  /** Optional existing overlay slot, for example a bound drawer in a floating layout. */
  mount?: HTMLElement;
}
export interface WorkspaceOptions {
  panels: Record<string, WorkspacePanel>;
  desktop?: Partial<Record<DesktopPlacement, WorkspaceRegion>>;
  mobile?: {
    below?: number;
    /** Overlays the background by default. Use 'dock' to reserve space for the inspector and pinned controls. */
    inspector?: Omit<GridRegionOptions, 'content'> & Pick<WorkspaceRegion, 'behavior'> & ContentSizing;
    background?: Pick<WorkspaceRegion, 'arrangement' | 'minSize'>;
  };
  /** Enable placement menus for all panels except those explicitly locked. */
  customizable?: boolean;
  escape?: boolean | (() => boolean);
  onModeChange?: (mode: WorkspaceMode, regions: Partial<Record<WorkspacePlacement, GridRegionController>>) => void;
}
export interface WorkspaceArrangement {
  panels: Record<string, WorkspacePlacement>;
  regions: Partial<Record<WorkspacePlacement, { collapsed: boolean; size?: number; snap?: number }>>;
}
export interface WorkspaceState {
  desktop: WorkspaceArrangement;
  mobile: WorkspaceArrangement;
}

/** Snapping is an explicit alternative to fitting the visible inspector content. */
export function inspectorSettings(options: WorkspaceOptions, restoredSnap?: number) {
  const inspector = options.mobile?.inspector;
  // Existing workspace snapshots can carry an explicit stop from the previous defaults.
  const fitContent = inspector?.fitContent ??
    (inspector?.snapPoints === undefined && inspector?.initialSnap === undefined && restoredSnap === undefined);
  const snapPoints = inspector?.snapPoints ?? (fitContent || inspector?.resizable === false ? undefined : [0.4, 0.8]);
  return { ...inspector, behavior: inspector?.behavior ?? 'overlay', fitContent, snapPoints };
}

export function arrangement(options: WorkspaceOptions) {
  const entries = Object.entries(options.panels);
  if (!entries.length || new Set(entries.map(([, panel]) => node(panel.content))).size !== entries.length)
    throw new RangeError('Expected unique workspace panels');
  validateSize(options.mobile?.below);
  for (const config of Object.values(options.desktop ?? {})) {
    validateSize(config.width);
    validateSize(config.height);
    if (config.mount && config.behavior !== 'overlay') throw new RangeError('Only overlays accept an existing slot');
  }
  function destinations(id: string, mode: WorkspaceMode): readonly WorkspacePlacement[] {
    if (!Object.hasOwn(options.panels, id)) throw new RangeError('Unknown panel ' + id);
    const panel = options.panels[id];
    const initial =
      mode === 'desktop'
        ? panel.desktop
        : (panel.mobile ??
          (panel.desktop === 'background' ? 'background' : panel.desktop === 'bottom' ? 'pinned' : 'inspector'));
    const all = mode === 'desktop' ? desktopPlaces : mobilePlaces;
    const movable = panel.movable ?? true;
    const extra = typeof movable === 'object' ? (movable[mode] ?? []) : movable ? all : [];
    if (![initial, ...extra].every((place) => (all as readonly string[]).includes(place)))
      throw new RangeError('Invalid ' + mode + ' placement for ' + id);
    return [...new Set([initial, ...extra])];
  }
  function initial(mode: WorkspaceMode): WorkspaceArrangement {
    return { panels: Object.fromEntries(entries.map(([id]) => [id, destinations(id, mode)[0]])), regions: {} };
  }
  function validate(mode: WorkspaceMode, value: WorkspaceArrangement) {
    if (
      !value?.panels ||
      !value.regions ||
      Object.keys(value.panels).length !== entries.length ||
      entries.some(([id]) => !Object.hasOwn(value.panels, id) || !destinations(id, mode).includes(value.panels[id]))
    )
      throw new RangeError('Invalid workspace panel placement');
    const names: readonly string[] = mode === 'desktop' ? desktopPlaces : mobilePlaces;
    for (const [key, region] of Object.entries(value.regions)) {
      const config = mode === 'desktop' ? options.desktop?.[key as DesktopPlacement] : undefined;
      const interactive = mode === 'mobile' ? key === 'inspector' : config?.resizable || config?.collapsible;
      if (
        !names.includes(key) ||
        !interactive ||
        !region ||
        typeof region.collapsed !== 'boolean' ||
        (mode === 'desktop' && region.collapsed && !config?.collapsible)
      )
        throw new RangeError('Invalid workspace region');
      validateSize(region.size);
      const stops = mode === 'mobile' ? inspectorSettings(options, region.snap).snapPoints : config?.snapPoints;
      if (region.snap !== undefined && (!stops?.includes(region.snap) || region.size === undefined))
        throw new RangeError('Invalid workspace snap point');
    }
  }
  return { destinations, initial, validate };
}
