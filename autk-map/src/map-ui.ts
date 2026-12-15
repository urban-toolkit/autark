/**
 * @module AutkMapUi
 * DOM-based user interface controller for `AutkMap`.
 *
 * This module defines the `AutkMapUi` class, which creates and maintains the
 * map's floating UI elements, including the layer menu, thematic legend, and
 * optional performance overlay. It coordinates UI state with map layer render
 * state so that visibility, color-map display, picking, and active-layer
 * selection stay aligned with the current map contents.
 */

import { ColorMap, samePlace } from '@urban-toolkit/autk-core';
import type { ColorRGB, Ring } from '@urban-toolkit/autk-core';
import type { MapUiConfig } from './api';
import { AUTARK_CREDIT, createAttributionElement, mergeCredits } from './attribution';
import type { TileCredit } from './attribution';
import type { Layer } from './layer';
import { fitsHorizontalCategoricalLegend, legendLabelPlacements } from './legend-labels';
import type { AutkMap } from './map';
import type { SelectionTool } from './selection-overlay';

import * as d3 from 'd3';

/** Resolves a boolean or partial `MapUiConfig` into explicit per-element flags. */
export function resolveMapUiConfig(input: boolean | MapUiConfig | undefined): Required<MapUiConfig> {
    if (input === undefined || input === true) {
        return { menu: true, legend: true, selection: false, selectionFlow: false };
    }
    if (input === false) {
        return { menu: false, legend: false, selection: false, selectionFlow: false };
    }
    const selection = Boolean(input.selection);
    const selectionFlow = input.selectionFlow === undefined ? selection : Boolean(input.selectionFlow);
    return {
        menu: Boolean(input.menu),
        legend: Boolean(input.legend),
        selection,
        selectionFlow,
    };
}

const RAIL_ICON_ARROW = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="5.5" cy="18.5" r="2.2" fill="currentColor" stroke="none"/><path d="M7.2 16.8L18 6"/><path d="M12 6h6v6"/></svg>';
const RAIL_ICON_POLYGON = '<svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor"><polygon points="12,3.5 20.5,9.8 17.2,19.5 6.8,19.5 3.5,9.8"/></svg>';
const RAIL_ICON_RECT = '<svg viewBox="0 0 24 24" width="15" height="15" fill="currentColor"><rect x="4" y="4" width="16" height="16" rx="1"/></svg>';
const RAIL_ICON_MOVE = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3v18M3 12h18"/><path d="M9 6l3-3 3 3M9 18l3 3 3-3M6 9l-3 3 3 3M18 9l3 3-3 3"/></svg>';
const RAIL_ICON_UNDO = '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M9 14L4 9l5-5"/><path d="M4 9h10a5 5 0 0 1 0 10h-3"/></svg>';
const RAIL_ICON_DELETE = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h18"/><path d="M8 6V4h8v2"/><path d="M6 6l1 14h10l1-14"/><path d="M10 11v5M14 11v5"/></svg>';

const DRAW_RAIL_TOOLS: readonly { id: SelectionTool; title: string; icon: string }[] = [
    { id: 'arrow', title: 'Draw flow arrow (drag from origin to destination)', icon: RAIL_ICON_ARROW },
    { id: 'polygon', title: 'Draw polygon region (click vertices, double-click or Enter to finish)', icon: RAIL_ICON_POLYGON },
    { id: 'rectangle', title: 'Draw rectangle region (drag on map)', icon: RAIL_ICON_RECT },
];

const EYE_SVG = `<svg viewBox="0 0 16 16" width="20" height="20" fill="#555"><path d="M8 3C4.134 3 1 8 1 8s3.134 5 7 5 7-5 7-5-3.134-5-7-5zm0 8.5a3.5 3.5 0 1 1 0-7 3.5 3.5 0 0 1 0 7zm0-5.5a2 2 0 1 0 0 4 2 2 0 0 0 0-4z"/></svg>`;
const RAMP_SVG  = `<svg viewBox="0 0 16 16" width="20" height="20"><rect x="1"   y="6" width="3.5" height="5" rx="1" fill="#4169e1"/><rect x="4.5" y="6" width="3"   height="5"        fill="#44cccc"/><rect x="7.5" y="6" width="3"   height="5"        fill="#fdd34d"/><rect x="10.5" y="6" width="3.5" height="5" rx="1" fill="#e04444"/></svg>`;
const HOVER_ICON = '<path d="m5 4 4 15 3-6 7-2Z" fill="currentColor"/>';
const CLICK_ICON = '<circle cx="12" cy="12" r="6"/><path d="M12 3v5m0 8v5M3 12h5m8 0h5"/>';
const INTERACTION_MODES = [
    { label: 'Interaction only', icon: '<circle cx="12" cy="12" r="8"/><path d="m6.35 6.35 11.3 11.3"/>' },
    { label: 'Hover', icon: HOVER_ICON },
    { label: 'Click', icon: CLICK_ICON },
    { label: 'Hover + Click', icon: '<path d="m3 3 4 14 3-6 7-2Z" fill="currentColor"/><circle cx="17" cy="17" r="3"/><path d="M17 12v3m0 4v3m-5-5h3m4 0h3"/>' },
] as const;

const DEBUG_FPS = false;

/**
 * Floating DOM UI controller for an `AutkMap` instance.
 *
 * `AutkMapUi` builds lightweight overlay controls in the map canvas container
 * and keeps them synchronized with the current layer stack and render state.
 * It exposes methods for building and tearing down the UI, responding to map
 * resize and layer lifecycle events, and updating legend and performance
 * displays.
 *
 * @example
 * const map = new AutkMap(canvas);
 * await map.init();
 *
 * map.ui.changeActiveLayer(map.layerManager.layers[0] ?? null);
 */
export class AutkMapUi {
    private static _nextInstanceId = 1;
    private readonly _instanceId = AutkMapUi._nextInstanceId++;
    /** Parent map instance used for UI interactions and layer updates. */
    protected _map: AutkMap;
    /** Margin in CSS pixels used to place floating UI panels. */
    protected _uiMargin: number = 10;
    /** Currently active layer shown in the legend panel. */
    protected _activeLayer: Layer | null = null;
    /** A menu selection (including none) takes priority over automatic legend refreshes. */
    private _legendSelectionExplicit = false;
    /** Root menu icon element toggling submenu visibility. */
    protected _menuIcon: HTMLDivElement | null = null;
    /** Submenu container listing layers and controls. */
    protected _subMenu: HTMLDivElement | null = null;
    /** Legend panel for thematic colormap display. */
    protected _legend: HTMLDivElement | null = null;
    /** Floating vertical selection editor rail (draw tools and move/undo/delete). */
    protected _selectionPanel: HTMLDivElement | null = null;
    private _selectionDrawStack: HTMLDivElement | null = null;
    private _selectionEditStack: HTMLDivElement | null = null;
    /** Cached 2D canvas context used to measure legend label widths accurately in browsers. */
    private _measureCtx: CanvasRenderingContext2D | null | undefined = undefined;
    /** Per-element visibility configuration currently applied. */
    private _uiConfig: Required<MapUiConfig> = { menu: false, legend: false, selection: false, selectionFlow: false };
    /** Performance overlay showing smoothed FPS and render time. */
    protected _performanceOverlay: HTMLDivElement | null = null;
    /** Persistent menu toggle handler removed during teardown. */
    protected _onMenuIconClick: ((event: MouseEvent) => void) | null = null;
    /** Branding shown independently of the optional map controls. */
    private _branding: HTMLDivElement | null = null;
    private _attribution: TileCredit[] = [];
    private _attributionEl: HTMLElement | null = null;
    private _brandingResizeObserver: ResizeObserver | null = null;

    /**
     * Creates a UI controller bound to a map instance.
     *
     * The UI is not inserted into the DOM until {@link buildUi} is called.
     *
     * @param map Parent map whose canvas, layers, and update APIs are used by the UI.
     */
    constructor(map: AutkMap) {
        this._map = map;
    }

    /** Parent map reference. */
    get map(): AutkMap { return this._map; }
    /** Updates the parent map reference used by subsequent UI operations. */
    set map(map: AutkMap) { this._map = map; }
    /** Layer currently used for legend display and pick activation. */
    get activeLayer(): Layer | null { return this._activeLayer; }
    /** Sets the cached active layer reference used by legend synchronization. */
    set activeLayer(layer: Layer | null) { this._activeLayer = layer; }

    // ── Resize ────────────────────────────────────────────────────────────────

    /**
     * Repositions floating UI elements to match the canvas location.
     *
     * This should be called after canvas size or page layout changes so the
     * menu, submenu, legend, and performance overlay remain anchored to the
     * correct corners of the map container.
     *
     * @returns Updates the inline position styles of any UI elements that have been built.
     */
    handleResize(): void {
        if (this._branding) {
            const canvas = this.map.canvas;
            Object.assign(this._branding.style, {
                left: `${canvas.offsetLeft}px`, top: `${canvas.offsetTop}px`,
                width: `${canvas.offsetWidth}px`, height: `${canvas.offsetHeight}px`,
                display: canvas.offsetWidth > 0 && canvas.offsetHeight > 0 ? 'block' : 'none',
            });
        }
        if (this._menuIcon) {
            this._menuIcon.style.top  = (this.map.canvas.offsetTop  + this._uiMargin) + 'px';
            this._menuIcon.style.left = (this.map.canvas.offsetLeft + this._uiMargin) + 'px';
        }
        if (this._subMenu) {
            this._subMenu.style.top  = (this.map.canvas.offsetTop  + 35 + 2 * this._uiMargin) + 'px';
            this._subMenu.style.left = (this.map.canvas.offsetLeft + this._uiMargin) + 'px';
        }
        if (this._legend) {
            const availableWidth = Math.max(0, this.map.canvas.clientWidth - 2 * this._uiMargin - 4);
            const availableHeight = Math.max(0, this.map.canvas.clientHeight - 2 * this._uiMargin - 4);
            const categoryList = this._legend.querySelector<HTMLElement>('.autk-map-legend-categories');
            let maxHeight = categoryList
                ? Math.min(availableHeight, Math.max(120, Math.min(170, Math.round(this.map.canvas.clientHeight * 0.35))))
                : availableHeight;
            this._legend.style.maxWidth = `${availableWidth}px`;
            this._legend.style.maxHeight = `${maxHeight}px`;

            // Snap overflowing vertical category lists to a whole-row boundary so no row is cut in half.
            if (categoryList) {
                categoryList.style.maxHeight = '';
                const titleEl = this._legend.firstElementChild as HTMLElement | null;
                const titleHeight = titleEl && titleEl !== categoryList ? titleEl.offsetHeight : 0;
                const maxListHeight = Math.max(0, maxHeight - titleHeight);
                if (categoryList.scrollHeight > maxListHeight) {
                    const rows = Array.from(categoryList.children) as HTMLElement[];
                    let lastCompleteIdx = -1;
                    for (let i = 0; i < rows.length; i++) {
                        if (rows[i].offsetTop + rows[i].offsetHeight <= maxListHeight) {
                            lastCompleteIdx = i;
                        } else {
                            break;
                        }
                    }
                    if (lastCompleteIdx >= 0 && lastCompleteIdx + 1 < rows.length) {
                        const snappedListHeight = Math.min(maxListHeight, rows[lastCompleteIdx + 1].offsetTop);
                        categoryList.style.maxHeight = `${snappedListHeight}px`;
                        maxHeight = titleHeight + snappedListHeight;
                        this._legend.style.maxHeight = `${maxHeight}px`;
                    }
                }
            }

            const width  = this._legend.offsetWidth;
            const height = this._legend.offsetHeight;
            this._legend.style.left = (this.map.canvas.offsetLeft + this.map.canvas.clientWidth  - 2 - width  - this._uiMargin) + 'px';
            this._legend.style.top  = (this.map.canvas.offsetTop  + this.map.canvas.clientHeight - 2 - height - this._uiMargin) + 'px';
        }
        if (this._attributionEl) {
            // Constrain the watermark instead of moving other overlays out of its way.
            this._attributionEl.style.maxWidth = this._legend?.style.visibility === 'visible'
                ? `${Math.max(0, this.map.canvas.clientWidth - this._legend.offsetWidth - 3 * this._uiMargin - 2)}px`
                : 'calc(100% - 20px)';
        }
        if (this._performanceOverlay) {
            this._performanceOverlay.style.left = (this.map.canvas.offsetLeft + this.map.canvas.clientWidth - 92 - this._uiMargin) + 'px';
            this._performanceOverlay.style.top = (this.map.canvas.offsetTop + this._uiMargin) + 'px';
        }
        if (this._selectionPanel) {
            const panelWidth = this._selectionPanel.offsetWidth || 34;
            const rightEdge = this.map.canvas.offsetLeft + this.map.canvas.clientWidth - this._uiMargin;
            this._selectionPanel.style.left = `${Math.max(this.map.canvas.offsetLeft + this._uiMargin, rightEdge - panelWidth)}px`;
            this._selectionPanel.style.top = `${this.map.canvas.offsetTop + this._uiMargin}px`;
        }
    }

    /**
     * Adds linked Autark and provider credits at the bottom left. Branding is
     * independent of `showUi`; only the credit strip intercepts pointer events.
     */
    buildBranding(): void {
        if (this._branding || !this.map.canvas.parentElement) return;

        this._branding = document.createElement('div');
        this._branding.className = 'autk-map-branding';
        Object.assign(this._branding.style, {
            position: 'absolute', pointerEvents: 'none', zIndex: '10', overflow: 'hidden',
        });
        this.map.canvas.parentElement.appendChild(this._branding);
        this.renderAttribution();
        if (typeof ResizeObserver !== 'undefined') {
            this._brandingResizeObserver = new ResizeObserver(() => this.handleResize());
            this._brandingResizeObserver.observe(this.map.canvas);
            if (this._legend) this._brandingResizeObserver.observe(this._legend);
        }
        this.handleResize();
    }

    /**
     * Sets the data-provider credits shown beside the Autark link. An empty list
     * removes provider credits while retaining Autark's credit.
     *
     * @param credits Credits to show, as plain strings or `{ text, url }` entries.
     */
    setAttribution(credits: readonly (string | TileCredit)[]): void {
        this._attribution = credits.map((credit) => (typeof credit === 'string' ? { text: credit } : credit));
        this.renderAttribution();
    }

    private renderAttribution(): void {
        if (!this._branding) return;
        this._attributionEl?.remove();
        this._attributionEl = createAttributionElement(document, mergeCredits([[AUTARK_CREDIT], this._attribution]));
        if (this._attributionEl) {
            this._branding.appendChild(this._attributionEl);
        }
        this.handleResize();
    }

    // ── Active layer ──────────────────────────────────────────────────────────

    /**
     * Activates a layer for picking without overriding an explicit legend selection.
     *
     * The provided layer is first validated against the current layer manager.
     * When a valid layer is found, this method makes picking exclusive by
     * disabling `isClick` on every other registered layer before enabling it on
     * the selected one. Unless the user explicitly chose a legend, the legend
     * follows the picking layer.
     *
     * Calls with `null` or with a layer object that is no longer the currently
     * registered instance are ignored.
     *
     * @param layer Layer to activate.
     * @returns Updates layer render state and refreshes the legend when activation succeeds.
     */
    changeActiveLayer(layer: Layer | null): void {
        layer = this._resolveActiveLayer(layer);
        if (!layer) return;
        if (!this._legendSelectionExplicit) this._activeLayer = layer;

        // Exclusive isClick: disable on all other vector layers
        this._map.layerManager.layers.forEach((l: Layer) => {
            if (l.layerInfo.id !== layer.layerInfo.id) {
                this.map.updateRenderInfo(l.layerInfo.id, { renderInfo: { isClick: false } });
            }
        });

        this.map.updateRenderInfo(layer.layerInfo.id, { renderInfo: { isClick: true } });
        this.updateLegendContent();
    }

    // ── Public API ────────────────────────────────────────────────────────────

    /**
     * Builds the map UI overlays according to the active UI configuration.
     *
     * Calling `buildUi()` directly without arguments builds the default menu and
     * legend controls (preserving backward compatibility); `AutkMap` calls
     * {@link applyConfig} with its resolved {@link MapUiConfig}.
     *
     * @param config Optional per-element UI configuration.
     * @returns Ensures the enabled UI DOM structure exists for the current map.
     */
    buildUi(config?: Required<MapUiConfig>): void {
        this.applyConfig(config ?? { menu: true, legend: true, selection: false, selectionFlow: false });
    }

    /**
     * Applies per-element UI visibility settings, building enabled panels lazily
     * and hiding disabled panels without losing map state.
     */
    applyConfig(config: Required<MapUiConfig>): void {
        this._uiConfig = { ...config };

        if (config.menu) {
            this.buildMenuIcon();
            this.buildSubMenu();
            this.buildLayerList();
            if (this._menuIcon) this._menuIcon.style.display = 'flex';
        } else {
            if (this._menuIcon) this._menuIcon.style.display = 'none';
            if (this._subMenu) this._subMenu.style.visibility = 'hidden';
        }

        if (config.legend) {
            this.buildLegend();
            this.syncLegendVisibility();
        } else if (this._legend) {
            this._legend.style.visibility = 'hidden';
        }

        if (config.selection || config.selectionFlow) {
            this.buildSelectionPanel();
            if (this._selectionPanel) this._selectionPanel.style.display = 'flex';
            this.refreshSelectionUi();
        } else {
            if (this._selectionPanel) this._selectionPanel.style.display = 'none';
            if (this.map.selectionTool !== 'none') {
                this.map.setSelectionTool('none');
            }
        }

        if (DEBUG_FPS) {
            this.buildPerformanceOverlay();
        }

        this.handleResize();
    }

    /** Updates the selection panel tooltip/aria status without rendering an intrusive flyout bubble. */
    setSelectionStatus(message: string | null): void {
        if (this._selectionPanel) {
            if (message) this._selectionPanel.setAttribute('data-selection-status', message);
            else this._selectionPanel.removeAttribute('data-selection-status');
        }
    }

    /** Synchronizes the vertical icon rail (draw tools and move/undo/delete controls). */
    refreshSelectionUi(): void {
        if (!this._selectionPanel || !this._selectionDrawStack || !this._selectionEditStack) {
            return;
        }

        const selections = this.map.namedSelections;
        const currentTool = this.map.selectionTool;
        const hasRegions = selections.some((s) => s.places.some((p) => p.kind === 'region'));
        const hasItems = selections.some((s) => !s.isEmpty);
        const accentColor = '#126a82';

        const makeRailButton = (opts: {
            title: string;
            icon?: string;
            active?: boolean;
            activeBg?: string;
            hoverBg?: string;
            disabled?: boolean;
            hasBottomBorder?: boolean;
            dataAttr?: [string, string];
            onClick: () => void;
        }): HTMLButtonElement => {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.title = opts.title;
            btn.setAttribute('aria-label', opts.title);
            if (opts.active !== undefined) btn.setAttribute('aria-pressed', String(opts.active));
            if (opts.dataAttr) btn.setAttribute(opts.dataAttr[0], opts.dataAttr[1]);
            btn.disabled = Boolean(opts.disabled);
            if (opts.icon) btn.innerHTML = opts.icon;

            const restBg = opts.active ? (opts.activeBg ?? accentColor) : '#ffffff';
            const restColor = opts.active ? '#ffffff' : '#333333';
            Object.assign(btn.style, {
                boxSizing: 'border-box',
                width: '100%',
                minWidth: '0',
                height: '32px',
                minHeight: '32px',
                maxHeight: '32px',
                padding: '0',
                margin: '0',
                border: '0',
                borderBottom: opts.hasBottomBorder ? '1px solid #e2e8f0' : 'none',
                borderRadius: '0',
                boxShadow: 'none',
                outline: 'none',
                lineHeight: '0',
                flexShrink: '0',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                backgroundColor: restBg,
                color: restColor,
                cursor: opts.disabled ? 'default' : 'pointer',
                opacity: opts.disabled ? '0.35' : '1',
                transition: 'background-color 0.12s ease',
            });
            if (!opts.disabled && !opts.active) {
                btn.addEventListener('pointerenter', () => {
                    btn.style.backgroundColor = opts.hoverBg ?? '#f4f4f4';
                });
                btn.addEventListener('pointerleave', () => {
                    btn.style.backgroundColor = restBg;
                });
            }
            btn.addEventListener('pointerdown', (e) => e.stopPropagation());
            btn.addEventListener('click', (e) => {
                e.stopPropagation();
                opts.onClick();
            });
            return btn;
        };

        // ── Stack 1: Draw tools (filtered by selection & selectionFlow flags) ──
        this._selectionDrawStack.replaceChildren();
        const visibleDrawTools = DRAW_RAIL_TOOLS.filter((tool) =>
            tool.id === 'arrow' ? this._uiConfig.selectionFlow : this._uiConfig.selection,
        );
        visibleDrawTools.forEach((tool, idx) => {
            const isActive = currentTool === tool.id;
            this._selectionDrawStack!.appendChild(makeRailButton({
                title: tool.title,
                icon: tool.icon,
                active: isActive,
                activeBg: accentColor,
                hasBottomBorder: idx < visibleDrawTools.length - 1,
                dataAttr: ['data-selection-tool', tool.id],
                onClick: () => {
                    this.map.setSelectionTool(isActive ? 'none' : tool.id);
                },
            }));
        });

        // ── Stack 2: Edit & Delete (Move, Undo, Delete) ──
        this._selectionEditStack.replaceChildren();

        const moveActive = currentTool === 'move';
        this._selectionEditStack.appendChild(makeRailButton({
            title: 'Move regions and attached arrows',
            icon: RAIL_ICON_MOVE,
            active: moveActive,
            activeBg: accentColor,
            disabled: !hasRegions,
            hasBottomBorder: true,
            dataAttr: ['data-selection-tool', 'move'],
            onClick: () => {
                this.map.setSelectionTool(moveActive ? 'none' : 'move');
            },
        }));

        this._selectionEditStack.appendChild(makeRailButton({
            title: 'Undo last selection edit',
            icon: RAIL_ICON_UNDO,
            disabled: !hasItems,
            hasBottomBorder: true,
            dataAttr: ['data-selection-action', 'undo'],
            onClick: () => {
                const target = [...this.map.namedSelections].reverse().find((s) => !s.isEmpty);
                if (!target) return;
                const prevRegions = target.places.filter(
                    (place): place is { kind: 'region'; ring: Ring } => place.kind === 'region',
                );
                target.undo();
                const removedRegions = prevRegions.filter((place) => !target.hasPlace(place));
                if (removedRegions.length > 0) {
                    for (const other of [...this.map.namedSelections]) {
                        if (other === target) continue;
                        for (const flow of [...other.flows]) {
                            if (removedRegions.some((r) => samePlace(flow.from, r) || samePlace(flow.to, r))) {
                                other.removeFlow(flow);
                            }
                        }
                        if (other.isEmpty) {
                            this.map.removeNamedSelection(other);
                        }
                    }
                }
                if (target.isEmpty) {
                    this.map.removeNamedSelection(target);
                }
                if (!this.map.namedSelections.some((s) => !s.isEmpty) && (currentTool === 'move' || currentTool === 'delete')) {
                    this.map.setSelectionTool('none');
                }
            },
        }));

        const deleteActive = currentTool === 'delete';
        this._selectionEditStack.appendChild(makeRailButton({
            title: 'Delete mode: click a region or flow arrow to remove it',
            icon: RAIL_ICON_DELETE,
            active: deleteActive,
            activeBg: '#dc2626',
            disabled: !hasItems,
            hasBottomBorder: false,
            dataAttr: ['data-selection-tool', 'delete'],
            onClick: () => {
                this.map.setSelectionTool(deleteActive ? 'none' : 'delete');
            },
        }));

        this.handleResize();
    }

    /**
     * Removes all UI DOM nodes, listeners, and cached UI state.
     *
     * After teardown, the instance retains only its map reference. Calling
     * {@link buildUi} again recreates the UI from scratch.
     *
     * @returns Detaches injected elements and clears cached element references.
     */
    destroy(): void {
        if (this._menuIcon && this._onMenuIconClick) {
            this._menuIcon.removeEventListener('click', this._onMenuIconClick);
        }

        this._brandingResizeObserver?.disconnect();
        this._branding?.remove();
        this._branding = null;
        this._attributionEl = null;
        this._brandingResizeObserver = null;

        this._menuIcon?.remove();
        this._subMenu?.remove();
        this._legend?.remove();
        this._selectionPanel?.remove();
        this._performanceOverlay?.remove();

        this._onMenuIconClick = null;
        this._menuIcon = null;
        this._subMenu = null;
        this._legend = null;
        this._selectionPanel = null;
        this._selectionDrawStack = null;
        this._selectionEditStack = null;
        this._performanceOverlay = null;
        this._activeLayer = null;
        this._legendSelectionExplicit = false;
    }

    /**
     * Updates the on-screen performance overlay.
     *
     * If the performance overlay has not been created, the call is ignored.
     *
     * @param fps Smoothed frames-per-second value to display.
     * @param frameTimeMs Frame time in milliseconds to display.
     * @returns Updates the overlay contents when the performance UI is enabled.
     */
    updatePerformance(fps: number, frameTimeMs: number): void {
        if (!this._performanceOverlay) {
            return;
        }

        this._performanceOverlay.innerHTML = `<div style="font-weight:600;">${fps.toFixed(1)} fps</div><div>${frameTimeMs.toFixed(1)} ms</div>`;
    }

    /**
     * Clears active-layer UI state after a layer is removed from the map.
     *
     * If the removed layer was the current active layer, the cached reference is
     * cleared before the legend visibility is recomputed.
     *
     * @param layerId Identifier of the removed layer.
     * @returns Synchronizes legend visibility with the remaining layer state.
     */
    handleLayerRemoved(layerId: string): void {
        if (this._activeLayer?.layerInfo.id === layerId) {
            this._activeLayer = null;
        }
        this.syncLegendVisibility();
    }

    /**
     * Refreshes legend state after layer render settings change.
     *
     * If the provided layer is still registered and has color-map rendering
     * enabled, it becomes the active legend layer unless the user has explicitly
     * selected a legend (or none). Refreshing data or colors preserves that choice.
     *
     * @param layer Layer whose legend-related state may have changed.
     * @returns Recomputes legend visibility and content for the current active layer.
     */
    refreshLegend(layer: Layer | null): void {
        const resolvedLayer = this._resolveActiveLayer(layer);
        if (!this._legendSelectionExplicit && resolvedLayer && resolvedLayer.layerRenderInfo.isColorMap) {
            this._activeLayer = resolvedLayer;
        }
        this.syncLegendVisibility();
        this.refreshLayerList();
    }

    /**
     * Rebuilds the layer list when visible layer state changes.
     *
     * This method is intended to be called after updates to render flags such as
     * `isSkip`, `isClick`, or `isColorMap`. To avoid unnecessary DOM work, the
     * list is repopulated only while the submenu is currently visible.
     *
     * @returns Re-renders the visible layer rows when the submenu is open.
     */
    refreshLayerList(): void {
        if (this._subMenu?.style.visibility !== 'visible') return;
        this.populateLayerList();
    }

    // ── State sync ────────────────────────────────────────────────────────────

    /**
     * Synchronizes legend visibility with the current active layer.
     *
     * The cached active layer is first validated against the current layer
     * manager. The legend is visible only when that resolved layer exists and
     * has color-map rendering enabled.
     *
     * @returns Updates legend visibility and redraws legend contents.
     */
    protected syncLegendVisibility(): void {
        if (!this._legend) return;
        if (!this._uiConfig.legend) {
            this._legend.style.visibility = 'hidden';
            this.handleResize();
            return;
        }
        this._activeLayer = this._resolveActiveLayer(this._activeLayer);
        const isColorMap = this._activeLayer?.layerRenderInfo.isColorMap ?? false;
        this._legend.style.visibility = isColorMap ? 'visible' : 'hidden';
        this.updateLegendContent();
        this.handleResize();
    }

    // ── Build structure (idempotent) ───────────────────────────────────────────

    /**
     * Creates the floating menu toggle button.
     *
     * The button is positioned relative to the map canvas and toggles submenu
     * visibility on click. When opening the submenu, the layer list is
     * repopulated so the displayed rows reflect current map state.
     *
     * Repeated calls are ignored after the element has been created.
     *
     * @returns Inserts the menu button into the canvas parent element.
     */
    protected buildMenuIcon(): void {
        if (this._menuIcon) return;

        this._menuIcon = document.createElement('div');
        this._menuIcon.id = this.scopedId('autkMapUi');
        this._menuIcon.setAttribute('data-autk-stage-inset', 'top-left');
        Object.assign(this._menuIcon.style, {
            width: '40px', height: '40px', position: 'absolute', display: 'flex',
            alignItems: 'center', justifyContent: 'center', zIndex: '11',
            backgroundColor: '#fff', border: 'none', borderRadius: '10px',
            cursor: 'pointer', boxShadow: '0 4px 16px rgba(0,0,0,0.15)',
            fontFamily: 'system-ui, sans-serif',
            top:  (this.map.canvas.offsetTop  + this._uiMargin) + 'px',
            left: (this.map.canvas.offsetLeft + this._uiMargin) + 'px',
        });

        this._menuIcon.innerHTML = `<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40" viewBox="0 0 40 40">
            <rect x="8"  y="10"   rx="1.5" ry="1.5" width="24" height="3.5" fill="#666" stroke="none"></rect>
            <rect x="8"  y="18.5" rx="1.5" ry="1.5" width="24" height="3.5" fill="#666" stroke="none"></rect>
            <rect x="8"  y="27"   rx="1.5" ry="1.5" width="24" height="3.5" fill="#666" stroke="none"></rect>
        </svg>`;

        this.map.canvas.parentElement?.appendChild(this._menuIcon);

        this._onMenuIconClick = (e) => {
            e.stopPropagation();
            if (!this._subMenu) return;
            const opening = this._subMenu.style.visibility !== 'visible';
            if (opening) this.populateLayerList();
            this._subMenu.style.visibility = opening ? 'visible' : 'hidden';
        };
        this._menuIcon.addEventListener('click', this._onMenuIconClick);
    }

    /**
     * Creates the submenu container used for layer controls.
     *
     * The container is initially hidden and positioned below the main menu
     * button. It serves as the parent for layer-related headings and rows.
     *
     * Repeated calls are ignored after the element has been created.
     *
     * @returns Inserts the submenu container into the canvas parent element.
     */
    protected buildSubMenu(): void {
        if (this._subMenu) return;

        this._subMenu = document.createElement('div');
        this._subMenu.id = this.scopedId('autkMapSubMenu');
        Object.assign(this._subMenu.style, {
            position: 'absolute', width: '260px', display: 'block', zIndex: '11',
            backgroundColor: '#fff', border: 'none', borderRadius: '10px',
            padding: '0', visibility: 'hidden',
            boxShadow: '0 4px 16px rgba(0,0,0,0.15)',
            fontFamily: 'system-ui, sans-serif', fontSize: '14px',
            overflow: 'hidden',
            top:  (this.map.canvas.offsetTop  + 35 + 2 * this._uiMargin) + 'px',
            left: (this.map.canvas.offsetLeft + this._uiMargin) + 'px',
        });

        this.map.canvas.parentElement?.appendChild(this._subMenu);
    }

    /**
     * Creates the layer list section inside the submenu.
     *
     * This method adds the static heading and the container later populated by
     * {@link populateLayerList}. If the section already exists, the call is
     * ignored.
     *
     * @returns Ensures the submenu contains the layer-list structure.
     */
    protected buildLayerList(): void {
        if (!this._subMenu || this._subMenu.querySelector(`#${this.scopedId('layersTitle')}`)) return;

        this._subMenu.appendChild(this.makeHeading('layersTitle', 'Layers'));

        const section = document.createElement('div');
        section.id = this.scopedId('layerListSection');
        Object.assign(section.style, { padding: '4px 0 6px' });
        this._subMenu.appendChild(section);
    }

    /**
     * Creates the floating vertical selection editor rail along the top-right edge of the map
     * (named selection group dots, draw tools, and move/undo/delete controls).
     */
    protected buildSelectionPanel(): void {
        if (this._selectionPanel || !this.map.canvas.parentElement) return;

        const panel = document.createElement('div');
        panel.id = this.scopedId('autkMapSelectionUi');
        panel.className = 'autk-map-selection-ui';
        panel.setAttribute('role', 'toolbar');
        panel.setAttribute('aria-label', 'Selection editor');
        panel.setAttribute('aria-orientation', 'vertical');
        Object.assign(panel.style, {
            boxSizing: 'border-box',
            position: 'absolute', display: 'flex', flexDirection: 'column', gap: '8px',
            zIndex: '11', width: '34px', padding: '0', margin: '0',
            top: `${this.map.canvas.offsetTop + this._uiMargin}px`,
            left: `${this.map.canvas.offsetLeft + this.map.canvas.clientWidth - 34 - this._uiMargin}px`,
        });
        panel.addEventListener('pointerdown', (e) => e.stopPropagation());

        const makeStack = (): HTMLDivElement => {
            const stack = document.createElement('div');
            Object.assign(stack.style, {
                boxSizing: 'border-box',
                display: 'flex', flexDirection: 'column', width: '34px',
                padding: '0', margin: '0',
                backgroundColor: '#ffffff',
                border: '1px solid rgba(15, 23, 42, 0.2)',
                borderRadius: '4px',
                boxShadow: '0 1px 5px rgba(0, 0, 0, 0.22)',
                overflow: 'hidden',
            });
            return stack;
        };

        const drawStack = makeStack();
        const editStack = makeStack();

        panel.append(drawStack, editStack);
        this.map.canvas.parentElement.appendChild(panel);
        this._brandingResizeObserver?.observe(panel);

        this._selectionPanel = panel;
        this._selectionDrawStack = drawStack;
        this._selectionEditStack = editStack;
    }

    /**
     * Creates the floating legend container.
     *
     * The legend is positioned in the lower-right corner of the map canvas and
     * remains hidden until an active layer with color-map rendering is available.
     *
     * Repeated calls are ignored after the element has been created.
     *
     * @param width Legend width in CSS pixels.
     * @param height Legend height in CSS pixels.
     * @returns Inserts the legend container into the canvas parent element.
     */
    protected buildLegend(width = 250, height = 80): void {
        if (this._legend) return;

        this._legend = document.createElement('div');
        this._legend.id = this.scopedId('autkMapLegend');
        Object.assign(this._legend.style, {
            position: 'absolute', display: 'flex', flexDirection: 'column', zIndex: '11', visibility: 'hidden',
            backgroundColor: '#fff', border: 'none', borderRadius: '10px',
            boxShadow: '0 4px 16px rgba(0,0,0,0.15)',
            fontFamily: 'system-ui, sans-serif', fontSize: '14px',
            boxSizing: 'border-box',
            width: width + 'px', height: 'auto',
            overflow: 'hidden',
            left: (this.map.canvas.offsetLeft + this.map.canvas.clientWidth  - 2 - width  - this._uiMargin) + 'px',
            top:  (this.map.canvas.offsetTop  + this.map.canvas.clientHeight - 2 - height - this._uiMargin) + 'px',
        });

        this.map.canvas.parentElement?.appendChild(this._legend);
        this._brandingResizeObserver?.observe(this._legend);
        this.handleResize();
    }

    /**
     * Creates the optional performance overlay.
     *
     * The overlay is positioned near the upper-right corner of the map canvas
     * and displays FPS and frame time values supplied through
     * {@link updatePerformance}. Repeated calls are ignored after the element
     * has been created.
     *
     * @returns Inserts the performance overlay into the canvas parent element.
     */
    protected buildPerformanceOverlay(): void {
        if (this._performanceOverlay) return;

        this._performanceOverlay = document.createElement('div');
        this._performanceOverlay.id = this.scopedId('autkMapPerformanceOverlay');
        Object.assign(this._performanceOverlay.style, {
            position: 'absolute', display: 'block', zIndex: '11',
            minWidth: '82px', padding: '8px 10px',
            backgroundColor: 'rgba(255,255,255,0.92)', borderRadius: '10px',
            boxShadow: '0 4px 16px rgba(0,0,0,0.15)',
            fontFamily: 'system-ui, sans-serif', fontSize: '12px', color: '#222',
            textAlign: 'right',
            left: (this.map.canvas.offsetLeft + this.map.canvas.clientWidth - 92 - this._uiMargin - 10) + 'px',
            top: (this.map.canvas.offsetTop + this._uiMargin) + 'px',
        });
        this._performanceOverlay.innerHTML = '<div style="font-weight:600;">0.0 fps</div><div>0.0 ms</div>';

        this.map.canvas.parentElement?.appendChild(this._performanceOverlay);
    }

    // ── Layer list population ─────────────────────────────────────────────────

    /**
     * Repopulates the submenu with one row per current layer.
     *
     * Existing row content is cleared before rows are rebuilt in the current
     * layer-manager order.
     *
     * @returns Recreates the layer list DOM when the section is available.
     */
    protected populateLayerList(): void {
        const section = this._subMenu?.querySelector(`#${this.scopedId('layerListSection')}`) as HTMLDivElement | null;
        if (!section) return;
        section.innerHTML = '';

        const all = this.map.layerManager.layers;
        for (const layer of all) {
            section.appendChild(this.makeLayerRow(layer));
        }
    }

    // ── Legend content ────────────────────────────────────────────────────────

    /**
     * Renders the legend contents for the active layer.
     *
     * The active layer is first validated against the current map state. When no
     * valid active layer remains, the legend contents are cleared. Otherwise,
     * this method renders the layer title and a color ramp derived from the
     * layer's colormap interpolator and computed labels.
     *
     * Categorical schemes use a scrollable list of labeled swatches, truncated
     * to the supported scheme size. Continuous schemes render a 100-step ramp.
     *
     * @param width Legend width in CSS pixels.
     * @param height Legend height in CSS pixels.
     * @returns Rebuilds the legend DOM for the resolved active layer.
     */
    protected updateLegendContent(width = 250, height = 80): void {
        if (!this._legend) return;

        this._activeLayer = this._resolveActiveLayer(this._activeLayer);
        if (!this._activeLayer) {
            this._legend.innerHTML = '';
            return;
        }

        this._legend.innerHTML = '';
        Object.assign(this._legend.style, { display: 'flex', flexDirection: 'column', height: 'auto', overflow: 'hidden' });

        const title = document.createElement('div');
        title.textContent = this._activeLayer.layerInfo.id;
        title.title = this._activeLayer.layerInfo.id;
        Object.assign(title.style, {
            flexShrink: '0', backgroundColor: '#fff',
            padding: '8px 14px 6px', fontWeight: '600', fontSize: '13px', lineHeight: '1.25',
            color: '#222', borderBottom: '1px solid #e8e8e8', textAlign: 'center', overflowWrap: 'anywhere',
        });
        this._legend.appendChild(title);

        const padding     = this._uiMargin;
        const innerWidth  = width - 4 * padding;
        const svgHeight   = Math.max(40, height - 40);

        const { config, computedDomain, computedLabels } = this._activeLayer.layerRenderInfo.colormap;
        const scale = config.interpolator ?? config;
        const labels = computedLabels ?? [];
        const isCategorical = ColorMap.isCategorical(scale);
        const samplingDomain = ColorMap.getSamplingDomain(scale, computedDomain);
        const colorMap = isCategorical
            ? ColorMap.getColorArray(scale, labels.length, labels)
            : ColorMap.getColorArray(scale, 100, samplingDomain);

        const useCompactCategorical = isCategorical && fitsHorizontalCategoricalLegend(
            labels,
            innerWidth,
            this.measureLegendLabelWidth,
        );

        if (isCategorical && !useCompactCategorical) {
            const list = document.createElement('div');
            list.className = 'autk-map-legend-categories';
            Object.assign(list.style, {
                position: 'relative', flex: '1 1 auto', minHeight: '0',
                overflowX: 'hidden', overflowY: 'auto',
                display: 'grid', gap: '6px', padding: '10px 14px',
            });
            colorMap.forEach((color, index) => {
                const row = document.createElement('div');
                Object.assign(row.style, {
                    display: 'grid', gridTemplateColumns: '12px minmax(0, 1fr)', gap: '8px', alignItems: 'start',
                });
                const swatch = document.createElement('span');
                swatch.setAttribute('aria-hidden', 'true');
                Object.assign(swatch.style, {
                    width: '12px', height: '12px', marginTop: '3px', borderRadius: '2px',
                    backgroundColor: `rgb(${color.r},${color.g},${color.b})`,
                });
                const label = document.createElement('span');
                label.textContent = labels[index];
                Object.assign(label.style, { fontSize: '12px', lineHeight: '18px', color: '#333', overflowWrap: 'anywhere' });
                row.append(swatch, label);
                list.appendChild(row);
            });
            this._legend.appendChild(list);
            this.handleResize();
            return;
        }

        const svg = d3.select(this._legend)
            .append('svg')
            .attr('viewBox', `0 0 ${width} ${svgHeight}`)
            .style('display', 'block')
            .style('width', '100%')
            .style('height', 'auto');
        const rectWidth = innerWidth / Math.max(colorMap.length, 1);
        const rectY     = 8;
        const rectH     = 12;
        const g         = svg.append('g').attr('transform', `translate(${2 * padding}, 0)`);

        g.selectAll<SVGRectElement, ColorRGB>('rect').data(colorMap).join('rect')
            .attr('x', (_d, i) => i * rectWidth).attr('y', rectY)
            .attr('width', rectWidth).attr('height', rectH)
            .style('fill',   (d) => `rgb(${d.r},${d.g},${d.b})`)
            .style('stroke', (d) => `rgb(${d.r},${d.g},${d.b})`)
            .style('stroke-width', '1px');

        const textData = legendLabelPlacements(labels, innerWidth, rectWidth, isCategorical);
        if (!isCategorical && config.type === 'diverging' && samplingDomain?.length === 3 && textData.length === 3) {
            textData[1].pos = Number(samplingDomain[1]) * innerWidth;
        }

        g.selectAll('text').data(textData).join('text')
            .text((d) => d.label)
            .attr('x', (d) => d.pos).attr('y', rectY + rectH + 13)
            .style('font-size', '12px').style('fill', '#333').style('text-anchor', (d) => d.anchor);

        this.handleResize();
    }

    /** Measures a 12px legend label in CSS pixels using a shared 2D canvas context when available. */
    private readonly measureLegendLabelWidth = (label: string): number => {
        if (this._measureCtx === undefined) {
            try {
                const canvas = document.createElement('canvas');
                const ctx = canvas.getContext('2d');
                if (ctx) {
                    ctx.font = '12px system-ui, sans-serif';
                }
                this._measureCtx = ctx;
            } catch {
                this._measureCtx = null;
            }
        }
        return this._measureCtx ? this._measureCtx.measureText(label).width : label.length * 7.2;
    };

    // ── Helpers ───────────────────────────────────────────────────────────────

    /**
     * Creates a layer-list row with visibility, color-map, and pick controls.
     *
     * Raster layers do not receive a picking button because they cannot be made
     * the active picking layer by this UI.
     *
     * @param layer Layer represented by the row.
     * @returns Newly created DOM row for the layer list.
     */
    private makeLayerRow(layer: Layer): HTMLDivElement {
        const row = document.createElement('div');
        Object.assign(row.style, {
            display: 'flex', alignItems: 'center', gap: '2px',
            padding: '4px 10px 4px 14px',
        });

        const eyeBtn = this.makeIconButton(EYE_SVG, !layer.layerRenderInfo.isSkip, () => {
            this.map.updateRenderInfo(layer.layerInfo.id, { renderInfo: { isSkip: !layer.layerRenderInfo.isSkip } });
        });

        const paletteBtn = layer.layerInfo.typeLayer === 'tiles'
            ? makeButtonSpacer()
            : (() => {
                const selected = this._activeLayer === layer && this._legend?.style.visibility === 'visible';
                const button = this.makeIconButton(RAMP_SVG, selected, () => {
                    this._legendSelectionExplicit = true;
                    this._activeLayer = selected ? null : layer;
                    // The selected legend owns thematic coloring; all other layers use their base colors.
                    for (const candidate of this.map.layerManager.layers) {
                        const enabled = !selected && candidate === layer;
                        if (candidate.supportsColorMap && Boolean(candidate.layerRenderInfo.isColorMap) !== enabled) {
                            this.map.updateRenderInfo(candidate.layerInfo.id, { renderInfo: { isColorMap: enabled } });
                        }
                    }
                    this.syncLegendVisibility();
                    this.refreshLayerList();
                });
                button.setAttribute('aria-label', `Show legend for ${layer.layerInfo.id}`);
                button.setAttribute('aria-pressed', String(selected));
                button.title = selected ? 'Hide legend' : 'Show legend';
                button.disabled = !layer.supportsColorMap;
                if (!layer.supportsColorMap) button.title = 'RGB imagery does not use a scalar color map';
                return button;
            })();

        const hovered = this.map.activeHoverLayer === layer;
        const picked = Boolean(layer.layerRenderInfo.isClick);
        const mode = Number(hovered) + 2 * Number(picked);
        const next = (mode + 1) % INTERACTION_MODES.length;
        const { label, icon } = INTERACTION_MODES[mode];
        const modeBtn = !layer.supportsHighlight ? makeButtonSpacer() : this.makeIconButton(
            `<svg aria-hidden="true" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${icon}</svg>`, true, () => {
                const id = layer.layerInfo.id;
                if (this.map.layerManager.searchByLayerId(id) !== layer) return;
                this.map.updateRenderInfo(id, { isHover: Boolean(next & 1) });
                if ((next & 2) && !picked) this.changeActiveLayer(layer);
                else if (!(next & 2) && picked) this.map.updateRenderInfo(id, { isClick: false });
            });
        if (layer.supportsHighlight) {
            const nextLabel = INTERACTION_MODES[next].label;
            modeBtn.style.color = '#25334a';
            modeBtn.title = `${label} → ${nextLabel}`;
            modeBtn.setAttribute('aria-label', `${layer.layerInfo.id}: ${label}. Switch to ${nextLabel}`);
        }

        const nameEl = document.createElement('span');
        nameEl.textContent = layer.layerInfo.id;
        Object.assign(nameEl.style, {
            flex: '1', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
            fontSize: '13px', color: '#333', marginLeft: '4px',
        });

        row.appendChild(eyeBtn);
        row.appendChild(paletteBtn);
        row.appendChild(modeBtn);
        row.appendChild(nameEl);
        return row;
    }

    /**
     * Creates a compact icon button for a layer-row action.
     *
     * The button's opacity reflects whether the corresponding action is
     * currently active.
     *
     * @param svg Inline SVG markup displayed inside the button.
     * @param active Whether the action is currently enabled.
     * @param onClick Click handler invoked when the button is pressed.
     * @returns Configured button element.
     */
    private makeIconButton(svg: string, active: boolean, onClick: () => void): HTMLButtonElement {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.innerHTML = svg;
        Object.assign(btn.style, {
            boxSizing: 'border-box',
            width: '28px', minWidth: '0', height: '28px', minHeight: '28px', maxHeight: '28px',
            flexShrink: '0', margin: '0',
            border: 'none', borderRadius: '4px', cursor: 'pointer',
            background: 'none', padding: '2px', display: 'flex',
            alignItems: 'center', justifyContent: 'center',
            opacity: active ? '1' : '0.25',
        });
        btn.addEventListener('click', onClick);
        return btn;
    }

    /**
     * Creates a styled submenu or legend heading element.
     *
     * @param id Element id assigned to the heading.
     * @param text Visible heading text.
     * @returns Styled heading element.
     */
    private scopedId(base: string): string {
        return `${base}-${this._instanceId}`;
    }

    private makeHeading(id: string, text: string): HTMLDivElement {
        const d = document.createElement('div');
        d.id = this.scopedId(id);
        d.textContent = text;
        Object.assign(d.style, {
            padding: '10px 14px 6px', fontWeight: '600', fontSize: '14px',
            color: '#222', borderBottom: '1px solid #e8e8e8',
        });
        return d;
    }

    /**
     * Resolves a cached layer reference against the current layer manager.
     *
     * This guards against stale references after layers are removed or replaced.
     * The layer is returned only when the current manager resolves the same
     * object instance for the layer id.
     *
     * @param layer Candidate layer reference.
     * @returns The current registered layer instance, or `null` when the reference is stale.
     */
    private _resolveActiveLayer(layer: Layer | null): Layer | null {
        if (!layer) {
            return null;
        }

        const currentLayer = this.map.layerManager.searchByLayerId(layer.layerInfo.id);
        return currentLayer === layer ? currentLayer : null;
    }
}

/** An empty element as wide as a layer-row icon button, so rows without that button stay aligned. */
function makeButtonSpacer(): HTMLSpanElement {
    const spacer = document.createElement('span');
    spacer.style.width = '28px';
    spacer.style.flexShrink = '0';
    return spacer;
}
