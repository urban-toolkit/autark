import { ColorMap } from '@urban-toolkit/autk-core';
import type { AutkMap } from './map';
import type { Layer } from './layer';
import type { SelectionTool } from './selection-overlay';
import { legendLabelPlacements } from './legend-labels';
import { MapEvent } from './types-events';

function changes() {
    const observers = new Set<() => void>();
    return {
        subscribe(listener: () => void) {
            observers.add(listener);
            return () => { observers.delete(listener); };
        },
        emit() { for (const listener of observers) listener(); },
        clear() { observers.clear(); },
    };
}

/** Map-owned state shared by native controls and explicitly attached views. */
export class MapControlState {
    private readonly layerChanges = changes();
    private readonly legendChanges = changes();
    private readonly selectionChanges = changes();
    private explicit = false;
    private status: string | null = null;
    active: Layer | null = null;

    constructor(private readonly map: AutkMap) {}

    private resolve(id: string) {
        return this.map.layerManager.searchByLayerId(id);
    }

    describe(layer: Layer) {
        return {
            id: layer.layerInfo.id,
            visible: !layer.layerRenderInfo.isSkip,
            canColor: layer.supportsColorMap,
            canInteract: layer.supportsHighlight,
            selected: this.active === layer && Boolean(layer.layerRenderInfo.isColorMap),
            hover: this.map.activeHoverLayer === layer,
            click: Boolean(layer.layerRenderInfo.isClick),
        };
    }

    activate(layer: Layer | null) {
        if (!layer || this.resolve(layer.layerInfo.id) !== layer) return;
        // A tile layer has no legend, so the legend stays with the data.
        if (!this.explicit && layer.supportsColorMap) this.active = layer;
        // This also takes Click, and the selection, from the layer that had it.
        this.map.updateRenderInfo(layer.layerInfo.id, { renderInfo: { isClick: true } });
        this.legendChanges.emit();
    }

    readonly layers = {
        subscribe: this.layerChanges.subscribe,
        getState: () => this.map.layerManager.layers.map(layer => this.describe(layer)),
        setOrder: (ids: readonly string[]) => this.map.setLayerOrder([...ids]),
        setVisible: (id: string, visible: boolean) =>
            this.map.updateRenderInfo(id, { renderInfo: { isSkip: !visible } }),
        setInteraction: (id: string, hover: boolean, click: boolean) => {
            const layer = this.resolve(id);
            if (!layer?.supportsHighlight) return;
            // Only the layer that has Click can lose its selection here: this one, or the one that gives Click up to it.
            const clicked = this.map.activeClickLayer;
            const hadSelection = clicked !== null && clicked.highlightedIds.length > 0;
            this.map.updateRenderInfo(id, { renderInfo: { isHover: hover } });
            if (click && !layer.layerRenderInfo.isClick) this.activate(layer);
            else if (!click && layer.layerRenderInfo.isClick)
                this.map.updateRenderInfo(id, { renderInfo: { isClick: false } });
            if (hadSelection && clicked.highlightedIds.length === 0)
                this.map.events.emit(MapEvent.CLICK, { layerId: clicked.layerInfo.id, selection: [] });
        },
        toggleLegend: (id: string) => {
            const layer = this.resolve(id);
            if (layer?.supportsColorMap) this.legend.select(this.describe(layer).selected ? null : id);
        },
    };

    readonly legend = {
        subscribe: this.legendChanges.subscribe,
        select: (id: string | null) => {
            const target = id === null ? null : this.resolve(id);
            if (id !== null && !target?.supportsColorMap) throw new RangeError('Expected a colorable layer');
            this.explicit = true;
            this.active = target;
            for (const layer of this.map.layerManager.layers) {
                const enabled = target === layer;
                if (layer.supportsColorMap && Boolean(layer.layerRenderInfo.isColorMap) !== enabled)
                    this.map.updateRenderInfo(layer.layerInfo.id, { renderInfo: { isColorMap: enabled } });
            }
            this.legendChanges.emit();
            this.layerChanges.emit();
        },
        getState: () => {
            const layer = this.active;
            if (!layer || this.resolve(layer.layerInfo.id) !== layer || !layer.layerRenderInfo.isColorMap) return null;
            const { config, computedDomain, computedLabels } = layer.layerRenderInfo.colormap;
            const scale = config.interpolator ?? config;
            const labels = [...(computedLabels ?? [])];
            const categorical = ColorMap.isCategorical(scale);
            const domain = ColorMap.getSamplingDomain(scale, computedDomain);
            const colors = categorical ? ColorMap.getColorArray(scale, labels.length, labels)
                : ColorMap.getColorArray(scale, 100, domain);
            const ticks = legendLabelPlacements(labels, 1, 1 / Math.max(1, colors.length), categorical);
            if (!categorical && config.type === 'diverging' && domain?.length === 3 && ticks.length === 3)
                ticks[1].pos = Number(domain[1]);
            return { title: layer.layerInfo.id, categorical, labels, colors, ticks };
        },
    };

    readonly selection = {
        subscribe: this.selectionChanges.subscribe,
        getState: () => ({
            tool: this.map.selectionTool,
            status: this.status,
            hasRegions: this.map.namedSelections.some(s => s.places.some(p => p.kind === 'region')),
            hasItems: this.map.namedSelections.some(s => !s.isEmpty),
        }),
        toggle: (tool: SelectionTool) => this.map.setSelectionTool(this.map.selectionTool === tool ? 'none' : tool),
        undo: () => {
            const active = this.map.activeNamedSelection;
            const target = active && !active.isEmpty ? active : [...this.map.namedSelections].reverse().find(s => !s.isEmpty);
            if (target) this.map.undoNamedSelection(target);
        },
    };

    refreshLayers() { this.layerChanges.emit(); }
    refreshSelection(status = this.status) {
        this.status = status;
        this.selectionChanges.emit();
    }
    refreshLegend(layer: Layer | null) {
        if (this.active && this.resolve(this.active.layerInfo.id) !== this.active) this.active = null;
        if (!this.explicit && layer?.layerRenderInfo.isColorMap && this.resolve(layer.layerInfo.id) === layer)
            this.active = layer;
        this.legendChanges.emit();
    }
    destroy() {
        this.active = null;
        this.explicit = false;
        this.status = null;
        this.layerChanges.clear();
        this.legendChanges.clear();
        this.selectionChanges.clear();
    }
}

export type MapControls = Pick<MapControlState, 'layers' | 'legend' | 'selection'>;
