# GeoJSON keys on DB import and update

[Coordination index](../02-COORDINATION.md)

[Import](../../../autk-db/src/use-cases/load-geojson/use-case.ts#L85) and [update](../../../autk-db/src/use-cases/update-table/use-case.ts#L66) both validate GeoJSON IDs and generate missing ones. A change in only one path can make a previously imported feature impossible to update reliably.

## Proposed change

Extract a private DB helper for typed key validation, duplicate detection and collision-free generation. Preserve the distinction between numeric `0` and string `"0"`. Reserve supplied values before generating any keys. Updates by `id` or `geojson_id` still require an explicit feature ID. A generated GeoJSON ID belongs to its import. Keep it separate from the [session field](AUTK-ID.md).

## Acceptance tests

Run import, replacement and keyed update with the same fixtures. Include a later supplied key that collides with a generated candidate, invalid numbers, duplicate keys and a missing update key. Check that failed validation preserves the previous table and metadata.
