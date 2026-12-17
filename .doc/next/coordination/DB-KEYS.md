# GeoJSON keys on DB import and update

[Coordination index](../02-COORDINATION.md)

## Implementation

[Import](../../../autk-db/src/use-cases/load-geojson/use-case.ts) and [replacement and update](../../../autk-db/src/use-cases/update-table/use-case.ts) share [resolveGeojsonIds](../../../autk-db/src/internal/geojson-ids.ts). It validates string and finite numeric IDs, rejects duplicates and reserves supplied values before assigning missing IDs. Numeric `0` and string `"0"` are distinct public keys.

A generated ID belongs to its import or replacement. An update matching the public `geojson_id` or the internal row key `id` requires an explicit `feature.id`. Updates matching a property can omit it. The [session field](AUTK-ID.md) remains independent.

## Acceptance tests

[Vector writes](../../../autk-db/test/vector-loading.test.ts) cover collisions with later supplied keys, typed updates, invalid numbers, duplicates and missing update keys. Rejected writes preserve the previous rows and table metadata. [Building round trips](../../../autk-db/test/building-roundtrip.test.ts) distinguish internal row keys from public IDs.
