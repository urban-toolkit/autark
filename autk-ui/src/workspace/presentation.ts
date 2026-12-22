import { bindGrid, bindResponsive } from '../layout/responsive';
import type { GridRegionController, GridRegionOptions } from '../layout/grid-region';
import { grid, row, stack } from '../layout/composition';
import { bindDismissal } from '../interaction/dismissal';
import { inspectorSettings } from './arrangement';
import type { contentSizes } from '../interaction/content-sizing';
import type {
  WorkspaceArrangement,
  WorkspaceMode,
  WorkspaceOptions,
  WorkspacePlacement,
  WorkspaceRegion,
} from './arrangement';

export type RegionControllers = Partial<Record<WorkspacePlacement, GridRegionController>>;

/** Lay out only occupied tracks. Overlays share a second grid confined to the background cell. */
export function present(
  host: HTMLElement,
  mode: WorkspaceMode,
  options: WorkspaceOptions,
  state: WorkspaceArrangement,
  panels: Map<string, HTMLElement>,
  sizes: ReturnType<typeof contentSizes>,
) {
  const mobile = mode === 'mobile';
  const controllers: RegionControllers = {};
  const cleanup: (() => void)[] = [];
  const regions = new Map<WorkspacePlacement, HTMLElement[]>();
  for (const [id, element] of panels) {
    const place = state.panels[id];
    if (!regions.has(place)) regions.set(place, []);
    regions.get(place)!.push(element);
  }

  function track(place: WorkspacePlacement, content: HTMLElement, config: WorkspaceRegion): GridRegionOptions {
    const memory = state.regions[place];
    return {
      ...config,
      content,
      initialSize: memory?.size ?? config.initialSize,
      initialSnap: memory?.size === undefined ? config.initialSnap : memory.snap,
      initiallyCollapsed: memory?.collapsed ?? config.initiallyCollapsed,
      onCollapsedChange(collapsed) {
        state.regions[place] = { ...state.regions[place], collapsed };
        config.onCollapsedChange?.(collapsed);
      },
      onSizeReset() {
        state.regions[place] = { collapsed: false };
        if (place === 'inspector') sizes.saveHeight();
        config.onSizeReset?.();
      },
      onSizeChange(size, snap) {
        state.regions[place] = { collapsed: false, size, snap };
        if (place === 'inspector') sizes.saveHeight(size);
        config.onSizeChange?.(size, snap);
      },
    };
  }
  const docks: Record<string, GridRegionOptions> = {};
  const overlays: Record<string, GridRegionOptions> = {};
  const inspector = inspectorSettings(options, state.regions.inspector?.snap);
  for (const [place, items] of regions) {
    const config: WorkspaceRegion =
      place === 'inspector'
        ? {
            title: 'Inspector',
            minSize: 112,
            resizable: true,
            collapsible: true,
            initiallyCollapsed: inspector.collapsible !== false,
            ...inspector,
          }
        : place === 'pinned'
          ? { behavior: inspector.behavior }
          : mobile
            ? { minSize: 96, ...options.mobile?.background }
            : (options.desktop?.[place] ?? {});
    if (config.mount) {
      for (const item of items) if (item.parentElement !== config.mount) config.mount.append(item);
      continue;
    }
    const arrangement = config.arrangement ?? (place === 'background' ? 'grid' : 'stack');
    let content = items[0];
    if (items.length > 1) {
      const group =
        arrangement === 'row'
          ? row(items)
          : arrangement === 'stack'
            ? stack(items)
            : grid({ children: items, columns: mobile ? 1 : Math.ceil(Math.sqrt(items.length)) });
      content = group.element;
      content.classList.add('autk-workspace-group');
      cleanup.push(() => content.remove());
    }
    content.dataset.workspaceRegion = place;
    cleanup.push(() => delete content.dataset.workspaceRegion);
    const target = config.behavior === 'overlay' && place !== 'background' ? overlays : docks;
    target[place] = track(place, content, config);
    if (config.collapsible) {
      cleanup.push(
        bindDismissal(content, {
          scoped: true,
          escape: options.escape,
          dismiss: () => controllers[place]?.collapse(),
        }),
      );
    }
  }
  function background() {
    const space = host.ownerDocument.createElement('div');
    space.setAttribute('aria-hidden', 'true');
    cleanup.push(() => space.remove());
    return { content: space, minSize: mobile ? options.mobile?.background?.minSize ?? 96 : 96 };
  }
  function layout(root: HTMLElement, cells: Record<string, GridRegionOptions>) {
    cells.background ??= background();
    for (const region of Object.values(cells)) {
      const child = region.content as HTMLElement;
      if (child.parentElement !== root) root.append(child);
    }
    const middle = mobile ? ['background', 'pinned', 'inspector'] : ['top', 'background', 'bottom'];
    const vertical = middle.filter((name) => cells[name]);
    const horizontal = ['left', 'background', 'right'].filter((name) => cells[name]);
    const areas = vertical.map((name) => horizontal.map((col) => (col === 'background' ? name : col)).join(' '));
    const size = (name: string) => {
      const region = cells[name] as WorkspaceRegion;
      if (name === 'background') return 'minmax(0,3fr)';
      const side = name === 'left' || name === 'right';
      const dimension = side ? region.width : region.height;
      if (region.resizable || region.collapsible) return dimension === undefined ? 'minmax(0,2fr)' : dimension + 'px';
      if (name === 'pinned') return 'max-content';
      const limit = side ? '40%' : '32%';
      const bound = Math.min(dimension ?? Infinity, region.maxSize ?? Infinity);
      return Number.isFinite(bound) ? 'min(' + limit + ',' + bound + 'px)' : 'fit-content(' + limit + ')';
    };
    const release = bindGrid(root, {
      areas,
      rows: vertical.map(size),
      columns: horizontal.map(size),
      regions: cells,
    });
    cleanup.push(release);
    for (const [key, controller] of Object.entries(release.regions)) {
      const place = key as WorkspacePlacement;
      controllers[place] = {
        ...controller,
        restoreSize(size) {
          controller.restoreSize(size);
          state.regions[place] = { collapsed: controller.isCollapsed(), size };
        },
      };
      const region = cells[key];
      if (place === 'inspector' && region.fitContent && region.resizable && !region.snapPoints) {
        cleanup.push(sizes.bind(region.content as HTMLElement, controllers[place].restoreSize));
      }
    }
  }
  host.dataset.workspaceMode = mode;
  layout(host, docks);
  if (Object.keys(overlays).length) {
    const layer = host.ownerDocument.createElement('div');
    layer.className = 'autk-grid-layout autk-workspace-overlays';
    host.append(layer);
    cleanup.push(() => layer.remove());
    layout(layer, overlays);
    if (mobile) {
      // The empty track measures the exposed part of the background. Floating controls
      // can stay in that space while the canvas behind them keeps its full bounds.
      const exposed = overlays.background.content as HTMLElement;
      const inset = '--autk-workspace-inset-bottom';
      const previous = host.style.getPropertyValue(inset);
      const stop = bindResponsive(exposed, ({ height }) => {
        host.style.setProperty(inset, Math.max(0, layer.clientHeight - exposed.offsetTop - height) + 'px');
      }, [layer]);
      cleanup.push(() => {
        stop();
        host.style.setProperty(inset, previous);
      });
    }
  }
  return {
    controllers,
    dispose() {
      for (const stop of cleanup.reverse()) stop();
      delete host.dataset.workspaceMode;
    },
  };
}
