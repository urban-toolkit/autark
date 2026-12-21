# Mesh ownership in compute aggregation

[Coordination index](README.md)

[Object aggregation](../../../autk-compute/src/pipelines/render/render.ts) checks each nonempty mesh chunk or packed component before grouping. A missing, fractional, negative or out-of-range `featureIndex` raises an error identifying the layer and chunk. Multiple chunks can belong to the same feature. Empty features leave their object slots intact.

The default object key combines the layer ID and `autkId`. A non-null `objectIdProperty` value overrides the feature ID. Keys must be unique after encoding within a layer.

[Render mesh tests](../../../autk-compute/test/pipelines/render/render-mesh.test.ts) cover skipped rows, multipart features, invalid indices in separate chunks and packed polygons, polylines, roads and buildings, layer scope, property fallback and collisions.
