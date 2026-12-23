// Browser-only API. The root entry point stays safe to import without a DOM.
export * from './interaction/selection';
export * from './interaction/drawer';
export { contentSizes, type ContentSizing } from './interaction/content-sizing';
export * from './interaction/field';
export * from './interaction/keyboard';
export * from './interaction/dismissal';
export * from './interaction/focus';
export * from './interaction/position';
export * from './interaction/overlay';
export * from './interaction/overlays';
export * from './layout/workspace';
export type { GridRegion, GridRegionOptions, GridRegionSettings, GridRegionController } from './layout/grid-region';
export { bindResponsive, bindGrid, type GridTemplate, type GridOptions, type PanelSizing } from './layout/responsive';
export {
  controlRow,
  field,
  fieldGroup,
  grid,
  row,
  section,
  split,
  stack,
  toolbar,
  type LayoutChild,
} from './layout/composition';
export * from './components/actions';
export * from './components/controls';
export * from './components/feedback';
export * from './components/information';
export * from './components/inputs';
export * from './components/navigation';
export * from './components/overlays';

export { bindResize, type ResizeOptions } from './interaction/resize';
export { bindOverflow, type OverflowOptions } from './layout/overflow';
export { bindCompactSelection, type CompactSelectionOptions } from './interaction/compact';
export { sizeState, type SizeOptions, type SizeRange } from './interaction/sizing';

export * from './workspace/workspace';
export * from './compositions/edit';
export * from './compositions/navigation';
export * from './compositions/actions';
export * from './compositions/results';
