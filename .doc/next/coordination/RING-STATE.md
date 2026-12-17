# Polygon rings in shared URLs

[Coordination index](../02-COORDINATION.md)

Three consumers encode regions differently. [TaxiVis](../../../usecases/src/taxivis/urlstate.ts) closes query regions, [Urban Pulse](../../../usecases/src/urban-pulse/ui.ts) stores multiple rings and [Shadows](../../../usecases/src/shadows/ui.ts) rounds edits to five decimals.

## Proposed change

Document each existing format before introducing a common codec. Preserve closure, precision and ring boundaries when reading existing links. Keep application-specific query behavior outside the codec. See the [workspace compatibility plan](../06-WORKSPACE-UI.md#url-state-and-controls).

## Acceptance tests

Round-trip a saved link from each app. Include holes, multiple regions, already closed rings and a small polygon that collapses after rounding. Reject a collapsed query region without running an unrestricted query.
