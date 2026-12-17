# Polygon rings in shared URLs

[Coordination index](../02-COORDINATION.md)

## Implemented in Group C

The [region codecs](../../../autk-ui/src/regions.ts) preserve point order and explicit closure. Each app keeps its existing wire format.

| App | Coordinates | Ring boundaries |
| --- | --- | --- |
| [TaxiVis](../../../usecases/src/taxivis/urlstate.ts) | Compact decimal pairs rounded to five places, separated by `/` | Each `poly` field is a closed query ring. |
| [Urban Pulse](../../../usecases/src/urban-pulse/ui.ts) | Comma-separated values with four decimal places | Semicolons separate independent regions. |
| [Shadows](../../../usecases/src/shadows/ui.ts) | Comma-separated longitude and latitude with five decimal places | Each ROI or added building footprint holds one ring. |

For new fields with holes, `polygonsParam` separates polygons with a pipe. Each polygon begins with its exterior and appends holes separated by semicolons. Existing Pulse links use `ringsParam` and retain independent regions.

## Verification

[Codec tests](../../../autk-ui/test/regions.test.ts) cover boundaries, closure, geographic limits and collapse after rounding. Shape topology remains application-specific. [TaxiVis](../../../usecases/src/taxivis/sql.ts) validates both original and rounded query geometry with DB. A [rejected saved polygon](../../../usecases/test/taxivis-selection.test.ts) stops restoration before the default query can run.
