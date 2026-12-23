// ─── Plot entry point ───────────────────────────────────────────────────────

/** Unified plot wrapper used to instantiate and interact with plot types. */
export { AutkPlot } from './plot';

// ─── API and config types ───────────────────────────────────────────────────

export type { AutkDatum } from './types-plot';
export type { AnnotationCoordinate, Interval, OnAxis, PlotAnnotation, PlotAnnotationAxis, PlotAnnotationSeriesPoint } from './annotations';
export type { AnnotationStatistic, PlotAnnotationObservation, PlotAnnotationObservations } from './annotation-statistics';
export type { PlotSeriesGroup } from './series';

export type {
	PlotMargins,
	AxisTickOptions,
	TransformReducer,
	TransformResolution,
	Binning1dTransformConfig,
	Binning2dTransformConfig,
	BinningEventsTransformConfig,
	ReduceSeriesTransformConfig,
	PlotTransformConfig,
	SortTransformConfig,
	BoxStatsTransformConfig,
	FlowsTransformConfig,
	BinningHexTransformConfig,
	HierarchyTransformConfig,
	CumulativeTransformConfig,
	FoldTransformConfig,
	DensityTransformConfig,
	RegisteredTransformConfig,
	PlotConfig,
	PlotAxisScaleOptions,
	NumericPlotDomain,
	PlotScaleDomain,
	PlotType,
	UnifiedPlotConfig,
} from './api';

// ─── Events ─────────────────────────────────────────────────────────────────

/** Supported plot interaction events emitted by plot instances. */
export { PlotEvent } from './types-events';
export type { BrushAxisExtent, BrushExtent, DataBrushExtent, BrushReplayResult, BrushPhase, PlotClickEventData, PlotEventData, PlotEventRecord, PlotEventSource, PlotHoverEventData } from './types-events';

/** Shared plot base classes for data/transform and interactive behavior. */
export { PlotBaseData } from './plot-base-data';
export { PlotBaseInteractive } from './plot-base-interactive';
/** Rendered rows and bindings of an executed transform. */
export type { ResolvedPlotTransform } from './plot-base-data';

// ─── Shared style helpers ───────────────────────────────────────────────────

/** Default and highlight style helpers shared by every plot. */
export { PlotStyle } from './plot-style';
/** Number formats of the axes and bin labels: SI prefixes from one up, decimals under one ("0.5", not "500m"). */
export { defaultTickFormat, formatSiOrDecimal, numberOfKey } from './number-format';

// ─── Provenance ─────────────────────────────────────────────────────────────

/** Provenance graph, relation algebra, and entity id helpers. */
export { ProvenanceModel, compose, transpose, image, cardinality, featureId, markId } from './provenance';
/** Contract checks for transform provenance, for registered transforms and tests. */
export { checkProvenance, checkProvenanceReport, checkTransform, checkTransformReport } from './provenance/validate';
/** Plot registration, shared by built-in and user plots, and the check of the drawing contract. */
export { registerPlot, unregisterPlot, registeredPlot, hasRegisteredPlot, checkPlot } from './plots';
export type { PlotArrangeContext, PlotDefinition, PlotDrawContext, PlotHighlight, PlotHighlightContext, PlotSeries } from './plots';
export type { ScaleChannel, ResolvePlotDomain } from './plots/registered';
export type { ReduceBucketsOptions } from './transforms/kernel';
/** Highlight of a selection from another view (boolean, subset, custom), as a plot declares it and `checkPlot` reports it. */
export type { CustomPreset, HighlightDesign, HighlightMode, HighlightRule, MarkKind, SubsetChannel } from './plots';
export { treeOf } from './plots';
export type { TreeDatum } from './plots';
export type { SegregatedPart } from './plot-base-interactive';
export type { ContractReport, ContractViolation } from './provenance/validate';
export type { PlotProvenanceConfig, FilterCondition, TopKConfig } from './api';
export type {
	ProvenanceId,
	ProvenancePair,
	ProvenanceCardinality,
	ProvenanceStage,
	ProvenanceRelation,
	ProvenanceContribution,
	TransformProvenance,
	ProvenancePath,
	MarkContribution,
	FeatureShare,
	SeriesShare,
	SelectionShares,
} from './types-provenance';

// ─── Transform helpers ──────────────────────────────────────────────────────

/** Shared data transformation engine and ready-to-use transform presets. */
export * from './transforms';
