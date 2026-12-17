# Mesh ownership in compute aggregation

[Coordination index](../02-COORDINATION.md)

[Object aggregation](../../../autk-compute/src/compute-render.ts#L490) currently substitutes source index zero when a mesh has no `featureIndex`. It skips a group if no matching metadata exists. Either path can produce misleading object counts.

## Proposed change

Before grouping nonempty geometry, check that each source index is an integer within the dispatched layer’s feature range. Report the layer and mesh chunk when ownership is ambiguous. Keep object keys scoped to their [source layer](../../../autk-compute/src/compute-render.ts#L380).

## Acceptance tests

Check a valid row zero, a skipped middle row, multiple chunks per feature, missing, negative, fractional and out-of-range indices. Verify invalid chunks never increase the count for object zero. Exercise missing object properties, string coercion, duplicate keys and identical local keys in different layers.
