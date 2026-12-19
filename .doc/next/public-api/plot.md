# Plot public API

[Report and counting rules](../10-PUBLIC-API.md) · [Entry point](../../../autk-plot/src/index.ts) · [Package manifest](../../../autk-plot/package.json)

`@urban-toolkit/autk-plot` at `cc8304f7` exposes 40 runtime names and 112 type-only names.

## Classes

| Class | Declared methods | Source |
| --- | ---: | --- |
| [`AutkPlot`](#autkplot) | 8 | [`plot.ts`](../../../autk-plot/src/plot.ts) |
| [`PlotBaseData`](#plotbasedata) | 3 | [`plot-base-data.ts`](../../../autk-plot/src/plot-base-data.ts) |
| [`PlotBaseInteractive`](#plotbaseinteractive) | 7 | [`plot-base-interactive.ts`](../../../autk-plot/src/plot-base-interactive.ts) |
| [`PlotStyle`](#plotstyle) | 6 | [`plot-style.ts`](../../../autk-plot/src/plot-style.ts) |
| [`ProvenanceModel`](#provenancemodel) | 6 | [`provenance/model.ts`](../../../autk-plot/src/provenance/model.ts) |

### AutkPlot

```typescript
class AutkPlot {
    constructor(div: HTMLElement, config: UnifiedPlotConfig);
    get type(): PlotType;
    get instance(): PlotBaseInteractive;
    get selection(): AutkId[];
    get provenance(): ProvenanceModel;
    get events(): EventEmitter<PlotEventRecord<AutkId>>;
    getFeatureIndex(): FeatureIndex;
    setSelection(selection: readonly AutkId[], shares?: SelectionShares): void;
    setBrushExtent(extent: BrushExtent | null, options?: {
        selection?: readonly AutkId[];
    }): void;
    setHover(selection: readonly AutkId[]): void;
    setAnnotations(list: readonly PlotAnnotation[]): void;
    updateCollection(collection: import("geojson").FeatureCollection<import("geojson").Geometry | null>): void;
    draw(): void;
    destroy(): void;
}
```

### PlotBaseData

```typescript
abstract class PlotBaseData {
    getFeatureIndex(): FeatureIndex;
    constructor(config: PlotConfig);
    draw(): void;
    get provenance(): ProvenanceModel;
    abstract render(): void;
}
```

### PlotBaseInteractive

```typescript
abstract class PlotBaseInteractive extends PlotBaseData {
    constructor(config: PlotConfig);
    destroy(): void;
    get selection(): AutkId[];
    get events(): EventEmitter<PlotEventRecord>;
    updateCollection(collection: import("geojson").FeatureCollection<Geometry | null, GeoJsonProperties>): void;
    setSelection(selection: readonly AutkId[], shares?: SelectionShares): void;
    setBrushExtent(extent: BrushExtent | null, options?: {
        selection?: readonly AutkId[];
    }): void;
    get selectionPath(): {
        direction: "direct" | "inverse";
        path: ProvenancePath;
    } | null;
    configureSignalListeners(): void;
    setHover(selection: readonly AutkId[]): void;
    draw(): void;
}
```

### PlotStyle

```typescript
class PlotStyle {
    static readonly hover: ColorHEX;
    static get default(): ColorHEX;
    static get highlight(): ColorHEX;
    static get provenance(): ColorHEX;
    static get provenanceStroke(): ColorHEX;
    static get provenanceText(): ColorHEX;
    static setProvenanceColor(color: ColorHEX): void;
    static setHighlightColor(color: ColorHEX): void;
    static setDefaultColor(color: ColorHEX): void;
    static softSequentialDomain([min, max]: [
        number,
        number
    ]): [
        number,
        number
    ];
    static shade(index: number, count: number): string;
    static shades(keys: string[]): (key: string) => string;
    static get grid(): ColorHEX;
}
```

### ProvenanceModel

```typescript
class ProvenanceModel {
    constructor(stages: ProvenanceStage[], relations: ProvenanceRelation[], contributions?: ProvenanceContribution[], reducer?: TransformReducer);
    get stages(): ProvenanceStage[];
    get relations(): ProvenanceRelation[];
    get contributions(): ProvenanceContribution[];
    get reducer(): TransformReducer | undefined;
    get cardinalities(): {
        source: string;
        target: string;
        cardinality: ProvenanceCardinality;
    }[];
    registerMarks(rowIds: ProvenanceId[]): void;
    composed(): ProvenanceRelation["pairs"];
    direct(features: readonly AutkId[]): ProvenancePath;
    inverse(ids: ProvenanceId[]): ProvenancePath;
    contribution(rowId: ProvenanceId, selected: ReadonlySet<AutkId>): MarkContribution;
    featureShares(rowIds: Iterable<ProvenanceId>, seriesByRow?: ReadonlyMap<ProvenanceId, string>): SelectionShares;
}
```

## Functions

[`number-format.ts`](../../../autk-plot/src/number-format.ts)

```typescript
function defaultTickFormat(value: d3.NumberValue): string;
function formatSiOrDecimal(value: number, si: (value: number) => string, decimal: (value: number) => string): string;
function numberOfKey(key: string): number | undefined;
```

[`plots/hierarchy-tree.ts`](../../../autk-plot/src/plots/hierarchy-tree.ts)

```typescript
function treeOf(rows: HierarchyNodeRow[]): d3.HierarchyNode<TreeDatum>;
```

[`plots/registered.ts`](../../../autk-plot/src/plots/registered.ts)

```typescript
function checkPlot(definition: PlotDefinition, div: HTMLElement, config: Omit<PlotConfig, 'div'>): ContractReport & {
    designs: HighlightDesign[];
};
function hasRegisteredPlot(name: string): boolean;
function registeredPlot(name: string | undefined): PlotDefinition;
function registerPlot(definition: PlotDefinition): void;
function unregisterPlot(name: string): boolean;
```

[`provenance/model.ts`](../../../autk-plot/src/provenance/model.ts)

```typescript
function featureId(autkId: AutkId): ProvenanceId;
function markId(rowId: ProvenanceId): ProvenanceId;
```

[`provenance/relations.ts`](../../../autk-plot/src/provenance/relations.ts)

```typescript
function cardinality(relation: ProvenancePair[]): ProvenanceCardinality;
function compose(first: ProvenancePair[], second: ProvenancePair[]): ProvenancePair[];
function image(relation: ProvenancePair[], sources: Iterable<ProvenanceId>): ProvenanceId[];
function transpose(relation: ProvenancePair[]): ProvenancePair[];
```

[`provenance/validate.ts`](../../../autk-plot/src/provenance/validate.ts)

```typescript
function checkProvenance(featureIds: readonly AutkId[] | number, rows: AutkDatum[], provenance: TransformProvenance, valueField?: string): string[];
function checkProvenanceReport(featureIds: readonly AutkId[] | number, rows: AutkDatum[], provenance: TransformProvenance, valueField?: string): ContractReport;
function checkTransform(definition: TransformDefinition, collection: FeatureCollection<Geometry | null, GeoJsonProperties>, options?: Record<string, unknown>, columns?: string[]): string[];
function checkTransformReport(definition: TransformDefinition, collection: FeatureCollection<Geometry | null, GeoJsonProperties>, options?: Record<string, unknown>, columns?: string[]): ContractReport;
```

[`transforms/index.ts`](../../../autk-plot/src/transforms/index.ts)

```typescript
function run(rows: AutkDatum[], config: PlotTransformConfig, columns: string[]): ExecutedPlotTransform;
```

[`transforms/kernel.ts`](../../../autk-plot/src/transforms/kernel.ts)

```typescript
function collectBuckets(options: ReduceBucketsOptions): CollectedBucket[];
function reduceBuckets(options: ReduceBucketsOptions): ReducedBucket[];
```

[`transforms/provenance.ts`](../../../autk-plot/src/transforms/provenance.ts)

```typescript
function binnedProvenance(options: {
    rows: Row[];
    buckets: CollectedBucket[];
    bins: Map<string, ProvenanceId>;
    binLabel: string;
    aggregateLabel?: string;
    rowKeys: string[];
    reducer: TransformReducer;
}): TransformProvenance;
function cumulativeProvenance(options: {
    units: Row[];
    bars: CollectedBucket[];
    rowIds: ProvenanceId[];
    reducer: TransformReducer;
}): TransformProvenance;
function flowProvenance(options: {
    segments: Row[];
    segmentIds: ProvenanceId[];
    linkBuckets: CollectedBucket[];
    linkId: (key: string) => ProvenanceId;
    endsOf: (key: string) => [
        ProvenanceId,
        ProvenanceId
    ];
    linkGroup: (key: string) => string;
    nodeUnits: Row[];
    nodeBuckets: CollectedBucket[];
    nodeId: (key: string) => ProvenanceId;
    nodeGroup: (key: string) => string;
    rowIds: ProvenanceId[];
    reducer: TransformReducer;
}): TransformProvenance;
function hierarchyProvenance(options: {
    levelUnits: Row[][];
    levelBuckets: CollectedBucket[][];
    levelLabels: string[];
    nodeId: (key: string) => ProvenanceId;
    parentOf: (key: string) => string | null;
    rowIds: ProvenanceId[];
    reducer: TransformReducer;
}): TransformProvenance;
function indexedBins(labels: string[], keys: string[], prefix: string): Map<string, ProvenanceId>;
function rowwiseProvenance(rows: Row[]): TransformProvenance;
function unnestedProvenance(options: {
    units: Row[];
    unitIds: ProvenanceId[];
    unitLabel: string;
    buckets: CollectedBucket[];
    rowKeys: string[];
    reducer: TransformReducer;
    bucketLabel?: string;
    groupOf?: (key: string) => string;
}): TransformProvenance;
```

[`transforms/registry.ts`](../../../autk-plot/src/transforms/registry.ts)

```typescript
function registeredTransform(name: string): TransformDefinition;
function registerTransform(definition: TransformDefinition): void;
function shapeFields(shape: RowShape): string[];
function shapeOutput<S extends keyof ShapeExtras>(transform: {
    preset: string;
    name?: string;
} | undefined, shape: S): ShapeExtras[S] | undefined;
function unregisterTransform(name: string): boolean;
```

## Enums and constants

[`types-events.ts`](../../../autk-plot/src/types-events.ts)

```typescript
enum PlotEvent {
    CLICK = "click",
    HOVER = "hover",
    BRUSH = "brush",
    BRUSH_Y = "brushY",
    BRUSH_X = "brushX"
}
```

## Type-only exports

Each link opens the source that defines the listed types.

| Source | Names |
| --- | --- |
| [`annotation-statistics.ts`](../../../autk-plot/src/annotation-statistics.ts) | `AnnotationStatistic`, `PlotAnnotationObservation`, `PlotAnnotationObservations` |
| [`annotations.ts`](../../../autk-plot/src/annotations.ts) | `AnnotationCoordinate`, `Interval`, `OnAxis`, `PlotAnnotation`, `PlotAnnotationAxis`, `PlotAnnotationSeriesPoint` |
| [`api.ts`](../../../autk-plot/src/api.ts) | `AxisTickOptions`, `Binning1dTransformConfig`, `Binning2dTransformConfig`, `BinningEventsTransformConfig`, `BinningHexTransformConfig`, `BoxStatsTransformConfig`, `CumulativeTransformConfig`, `DensityTransformConfig`, `FilterCondition`, `FlowsTransformConfig`, `FoldTransformConfig`, `HierarchyTransformConfig`, `NumericPlotDomain`, `PlotAxisScaleOptions`, `PlotConfig`, `PlotMargins`, `PlotProvenanceConfig`, `PlotScaleDomain`, `PlotTransformConfig`, `PlotType`, `ReduceSeriesTransformConfig`, `RegisteredTransformConfig`, `SortTransformConfig`, `TopKConfig`, `TransformReducer`, `TransformResolution`, `UnifiedPlotConfig` |
| [`plot-base-data.ts`](../../../autk-plot/src/plot-base-data.ts) | `ResolvedPlotTransform` |
| [`plot-base-interactive.ts`](../../../autk-plot/src/plot-base-interactive.ts) | `SegregatedPart` |
| [`plots/hierarchy-tree.ts`](../../../autk-plot/src/plots/hierarchy-tree.ts) | `TreeDatum` |
| [`plots/partial-design.ts`](../../../autk-plot/src/plots/partial-design.ts) | `CustomPreset`, `HighlightDesign`, `HighlightMode`, `HighlightRule`, `MarkKind`, `SubsetChannel` |
| [`plots/registered.ts`](../../../autk-plot/src/plots/registered.ts) | `PlotArrangeContext`, `PlotDefinition`, `PlotDrawContext`, `PlotHighlight`, `PlotHighlightContext`, `PlotSeries`, `ResolvePlotDomain`, `ScaleChannel` |
| [`provenance/validate.ts`](../../../autk-plot/src/provenance/validate.ts) | `ContractReport`, `ContractViolation` |
| [`series.ts`](../../../autk-plot/src/series.ts) | `PlotSeriesGroup` |
| [`transforms/index.ts`](../../../autk-plot/src/transforms/index.ts) | `ExecutedPlotTransform` |
| [`transforms/kernel.ts`](../../../autk-plot/src/transforms/kernel.ts) | `CollectedBucket`, `ReduceBucketsOptions`, `ReducedBucket`, `Row` |
| [`transforms/presets/binning-1d.ts`](../../../autk-plot/src/transforms/presets/binning-1d.ts) | `Binning1dBinRow`, `ExecutedBinning1dTransform` |
| [`transforms/presets/binning-2d.ts`](../../../autk-plot/src/transforms/presets/binning-2d.ts) | `Binning2dCellRow`, `ExecutedBinning2dTransform` |
| [`transforms/presets/binning-events.ts`](../../../autk-plot/src/transforms/presets/binning-events.ts) | `BinningEventsBucketRow`, `ExecutedBinningEventsTransform` |
| [`transforms/presets/binning-hex.ts`](../../../autk-plot/src/transforms/presets/binning-hex.ts) | `BinningHexRow`, `ExecutedBinningHexTransform` |
| [`transforms/presets/box-stats.ts`](../../../autk-plot/src/transforms/presets/box-stats.ts) | `BoxStatsRow`, `ExecutedBoxStatsTransform` |
| [`transforms/presets/cumulative.ts`](../../../autk-plot/src/transforms/presets/cumulative.ts) | `CumulativeRow`, `ExecutedCumulativeTransform` |
| [`transforms/presets/density.ts`](../../../autk-plot/src/transforms/presets/density.ts) | `DensityPointRow`, `ExecutedDensityTransform` |
| [`transforms/presets/flows.ts`](../../../autk-plot/src/transforms/presets/flows.ts) | `ExecutedFlowsTransform`, `FlowLinkRow`, `FlowNodeRow`, `FlowRow` |
| [`transforms/presets/fold.ts`](../../../autk-plot/src/transforms/presets/fold.ts) | `ExecutedFoldTransform`, `FoldCellRow` |
| [`transforms/presets/hierarchy.ts`](../../../autk-plot/src/transforms/presets/hierarchy.ts) | `ExecutedHierarchyTransform`, `HierarchyNodeRow` |
| [`transforms/presets/reduce-series.ts`](../../../autk-plot/src/transforms/presets/reduce-series.ts) | `ExecutedReduceSeriesTransform`, `ReduceSeriesBucketRow` |
| [`transforms/presets/sort.ts`](../../../autk-plot/src/transforms/presets/sort.ts) | `ExecutedSortTransform` |
| [`transforms/registry.ts`](../../../autk-plot/src/transforms/registry.ts) | `ExecutedRegisteredTransform`, `RowShape`, `ShapeExtras`, `TransformDefinition`, `TransformOutput` |
| [`types-events.ts`](../../../autk-plot/src/types-events.ts) | `BrushAxisExtent`, `BrushExtent`, `BrushPhase`, `PlotClickEventData`, `PlotEventData`, `PlotEventRecord`, `PlotEventSource`, `PlotHoverEventData` |
| [`types-plot.ts`](../../../autk-plot/src/types-plot.ts) | `AutkDatum` |
| [`types-provenance.ts`](../../../autk-plot/src/types-provenance.ts) | `FeatureShare`, `MarkContribution`, `ProvenanceCardinality`, `ProvenanceContribution`, `ProvenanceId`, `ProvenancePair`, `ProvenancePath`, `ProvenanceRelation`, `ProvenanceStage`, `SelectionShares`, `SeriesShare`, `TransformProvenance` |
