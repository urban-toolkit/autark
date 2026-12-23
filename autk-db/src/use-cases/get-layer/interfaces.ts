import type { ParsedFilter } from '@urban-toolkit/autk-core';

/** Options controlling feature selection and export without changing stored data. */
export interface GetLayerOptions {
  /** Test stored vector features before export. Omit to return the entire layer. */
  filter?: ParsedFilter;
  /** Export individual OSM elements with source tags/identity when preserved provenance is available. */
  osmElements?: boolean;
}
