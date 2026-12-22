# Session feature identity with `autkId`

[Coordination index](README.md)

**Target release 5.1.0** · **Branch `feat/autkId`**

Use a numeric, top-level `feature.autkId` for feature interactions during a session. Each package that accepts vector features calls the same core enrichment routine. Core assigns missing IDs on the original features and validates existing ones. Each consumer resolves IDs against the order of its own data. [Package impact](#package-impact) · [Implementation roadmap](#implementation-roadmap)

**Breaking change.** The planned 5.1.0 API changes the meaning of numeric selections. A value of 2 could identify a feature anywhere in a collection. Existing 5.0 consumers that interpret it as the third row can silently select the wrong object. Document the change in the release notes and migrate linked packages together. Never guess whether a number is an ID or a position from its range.

Use `feature.autkId` for the enumerable top-level field and `autkId` for a local variable. Preserve GeoJSON `feature.id` and user properties, including any `feature.properties.autkId`. The plot field `AutkDatum.autkIds` holds the session IDs of contributing features.

## Shared FeatureIndex

**Decision.** Export a branded numeric `AutkId`, `ensureAutkIds()` and `FeatureIndex` from `@urban-toolkit/autk-core`. Core implements allocation, validation and conversion between session IDs and source positions. The index stores only numeric mappings. Applications that need geometry or properties keep their source data. Each consumer owns the lifetime of its index. Only the allocator is shared across the session.

```ts
import type { FeatureCollection, Geometry } from 'geojson'

export type AutkId = number & { readonly __autkId: 'session' }

export declare function ensureAutkIds(collection: FeatureCollection<Geometry | null>): void

export declare class FeatureIndex {
    constructor(collection: FeatureCollection<Geometry | null>)
    idAt(position: number): AutkId | undefined
    indexOf(autkId: AutkId): number | undefined
    idsAt(positions: readonly number[]): AutkId[]
    positionsOf(autkIds: readonly AutkId[]): number[]
}
```

Construction calls `ensureAutkIds()` automatically. DB and compute can call it directly when they only need to preserve IDs. Core applies the brand after validating or assigning a number. TypeScript rejects plain positions in ID-based setters. The runtime value remains a number, so direct array indexing still compiles.

| Accessor | Source |
| --- | --- |
| `map.getFeatureIndex(layerId)` | The IDs and input positions of all source features, including features that produced no mesh. |
| `plot.getFeatureIndex()` | The IDs and input positions before plot transforms, filtering or sorting. |

Both accessors expose the existing core index for that load. Single lookups return `undefined` for a missing match. Batch lookups preserve request order and skip missing matches. Retrieve the current index after a successful replacement. Failed replacements leave the previous index active.

## Session identity

- **Scope.** One session has one allocator. On a page, use a versioned `Symbol.for` key on `globalThis` following the [CRS registry](../../../autk-core/src/crs.ts#L7). Separate bundles in that JavaScript global share the counter. A worker, iframe or separate Node context has its own global. Assign IDs before sending features there. If it creates features, have the session owner reserve a block for it or assign IDs on return. Independent pages and server requests have separate lifetimes.
- **Allocation.** Validate existing nonnegative safe integers, including zero, and reject duplicates within a collection with both offsets. Check that every missing ID is writable and detect repeated references to the same feature before mutation. Reserve a contiguous range above the highest ID seen, synchronously and before yielding. Detect exhaustion before writing. Never recycle IDs on layer disposal. For DB-created rows, reserve a range once per batch on the host and carry it into the query.
- **Preservation.** Treat the same supplied ID across collections as an assertion of shared identity. A later unrelated import carrying an already issued number is indistinguishable from a copy. Reserve `autkId` for the live session. Strip that field at an explicit external export or fresh-import boundary when the session changes. Use domain keys for URLs and independent datasets. A file loaded twice without IDs creates two sets of identities.
- **Ownership.** Enrich before copying, reprojecting or filtering. A feature spread carries the enumerable field forward. A constructor that rebuilds a feature from just geometry and properties must carry it explicitly. Copies created before either collection is enriched need a known relationship. Provide a core enrichment function for apps that split input before calling any package.
- **Derived features.** Preserve identity through one-to-one computations and subsets. Give new entities such as windows and road segments their own IDs and retain their parent mapping. A plot aggregate can represent multiple source IDs through existing provenance.
- **Mutation.** A view snapshots its ID order at load. Rebuild the mapping on explicit collection replacement and intersect the selection with surviving IDs. Clear stale hover and brush geometry. Reject an invalid replacement before swapping state. Freeze the dispatch order of asynchronous computations and discard stale readbacks. Direct edits to the caller's array become visible on resubmission.

### Efficiency

Reserve IDs in constant time per batch after validation. Assignment and duplicate detection take linear time. The counter needs constant storage. Avoid a global table of all features. For dense consecutive IDs, store a base and count for arithmetic translation. For reordered or sparse data, use an ID array and a reverse map for consumers that need both directions. A lookup should never walk the whole layer on pointer movement.

Preserve current map retention. [Vector components](../../../autk-map/src/layer-vector.ts#L245) already carry the source position and optional GeoJSON ID. Resolve the session ID with `index.idAt(component.featureIndex)`. For a highlight, resolve the ID to a position and locate the corresponding components. Keep `featureId` available for GeoJSON ID matching. No additional feature or property references are needed.

[Thematic updates](../../../autk-map/src/map.ts#L1237) retain the latest collection and property per layer for [color scale changes](../../../autk-map/src/map.ts#L1444). That collection can differ from the geometry source. Keep this cache separate from identity lookups. [Plot](../../../autk-plot/src/plot-base-data.ts#L133) continues to manage its own source rows.

| Features | Add sequential IDs | Build reverse map and ID array | 100,000 reverse lookups |
| ---: | ---: | ---: | ---: |
| 10,000 | 0.19 ms | 0.55 ms | 2.29 ms |
| 100,000 | 1.33 ms | 5.27 ms | 2.72 ms |
| 1,000,000 | 18.12 ms | 75.74 ms | 4.08 ms |

Local prototype, Node 26.13.1, median of seven runs per size. The assignment loop added a field to plain GeoJSON-shaped objects without preflight. The second loop scanned the reversed array, validated IDs, checked duplicates and populated a `Float64Array` and a `Map`. Lookups used a deterministic stride. Measure real browser loading, validation, DB transfer, retained memory and concurrent views separately. An ID array alone costs eight bytes per row. Reverse maps and object fields add engine-dependent overhead.

## Proposed public API

In the [skipped geometry example](MAP-PICKING.md#where-positions-diverge), A and C render while B has no geometry. Assume A, B and C have session IDs 41, 42 and 43. A click on C decodes component 1, follows `LayerComponent.featureIndex` to source position 2 and emits `[43]`. A plot with input order C, A selects C by ID 43. Hiding 43 on the map targets component 1. B has no map highlight.

```ts
// Proposed 5.1.0 semantics. Both views receive features enriched at load.
map.loadCollection('roads', { type: 'roads', collection: roads })
map.events.on(MapEvent.CLICK, ({ layerId, selection }) => {
  if (layerId === 'roads') plot.setSelection(selection)
})
plot.events.on(PlotEvent.CLICK, ({ selection }) => {
  map.setSelection('roads', selection)
})
```

**Migration.** Existing handlers that forward selections between views can keep their wiring when both views carry the same IDs. Resolve the position before accessing the app’s collection. This example assumes `roads.features` is still in the order submitted to map. After reordering, resubmit the data or use an index for the reordered array.

```ts
map.events.on(MapEvent.CLICK, ({ layerId, selection }) => {
    if (layerId !== 'roads') return
    const [autkId] = selection
    if (autkId === undefined) return
    const position = map.getFeatureIndex(layerId).indexOf(autkId)
    if (position !== undefined) showRoad(roads.features[position])
})

const selectedPositions = plot.getFeatureIndex().positionsOf(plot.selection)
```

A DB query can return a subset ordered by risk. Given layer IDs `[12, 31, 45]` and query IDs `[45, 12, 99]`, `map.getFeatureIndex('roads').positionsOf(queryIds)` returns `[2, 0]` and skips 99. A map and compute app can use the same operation without a plot.

## Finding ownership

See the [classification definitions](../../next/AUTARK-TAKEAWAYS.md#how-to-read-the-classifications).

| Finding | Classification | Owner and action |
| --- | --- | --- |
| Map components can diverge from source rows | Library correctness and compatibility | Translate at the map boundary. Keep component access available for existing users and custom meshes. |
| Apps repeatedly translate between stable keys and source positions | Candidate for shared code | Share the session resolver across packages. Keep domain-specific joins in the apps. |
| Duplicate keys can silently overwrite earlier entries in Pulse's lookup | Application implementation issue · edge case | Validate the collection in Pulse today. Preserve its key semantics when piloting the core index. The study did not measure duplicate keys in the shipped data. |
| Each app chooses its domain identifiers and their lifetime | Application responsibility | Keep dataset namespaces, composite keys and revision policies with the consumer. |

## Why the same selection can move to another object

Pulse builds [separate city maps](../../../usecases/src/pulse/app.ts#L154) and a [combined similarity result](../../../usecases/src/pulse/similarity.ts#L152). Suppose the New York map holds `[nyc:4, nyc:7]` and the result holds `[nyc:7, sf:12]`. Picking result zero means position one on the New York map and no match on the San Francisco map. The search sorted the results before the plot received them, so plot provenance must preserve the identity of the pulse at result zero.

| Existing implementation | Key and lifetime | What the package can absorb |
| --- | --- | --- |
| [TaxiVis](../../../usecases/src/taxivis/main.ts#L85) | Neighborhood code shared by original and projected geometry | Detect duplicate or missing codes and look up positions. The app still checks agreement between the two inputs. |
| [Urbane](../../../usecases/src/urbane/src/app.ts#L319) | Building ID across subsets, road ID within a segmented dataset | Reverse lookups against the right collection. Rebuild when segmentation changes. |
| [Pulse](../../../usecases/src/pulse/selection.ts#L10) | City-qualified pulse key within one map or plot | Replace both conversion loops and their private maps. |
| [Chronicles](../../../usecases/src/chronicles/matrix.ts#L70) | Source row ID, with the observation year tracked separately | Index original rows. A sorted or paged mark still maps through transform provenance. |
| [Shadows](../../../usecases/src/shadows/src/map.ts#L179) | Building source ID before and after a scenario edit | Replace linear searches and report which keys disappeared. |

For the new API, carry each pulse's session ID into [similarity points](../../../usecases/src/pulse/similarity.ts#L152) and rank rows. If a pulse appears in several beat bins, each bin needs a distinct identity and a link to its pulse. Keep the city-qualified key for saved searches. Keep observation years and parcel lineage explicit in Chronicles.

## Package impact

| Area | Current behavior and work to verify |
| --- | --- |
| **Core geometry** | [Mesh metadata](../../../autk-core/src/types-mesh.ts#L28) already carries `featureIndex`. Check point instances, [polygon fills and borders](../../../autk-core/src/triangulator-polygons.ts#L61), both polyline builders, multipart buildings, nested geometry collections and reprojection. [Buildings](../../../autk-core/src/triangulator-buildings.ts#L59) can retain an empty component. [Roofs and windows](../../../autk-core/src/triangulator-windows.ts#L46) can share a parent position while each window has its own ID. Preserve those distinctions. |
| **Core identity** | Use session IDs in `SelectionData` and layer-qualified semantic IDs in [NamedSelection](../../../autk-core/src/selection.ts#L29). Use typed keys for exact matching. `samePlace` distinguishes `0` and `"0"`, while the short `placeKey` label can coincide. Preserve existing serialized values. |
| **Map loading and lifecycle** | Enrich before reprojection during [vector layer creation](../../../autk-map/src/map.ts#L878). Associate the mapping with the layer instance and component table. Handle failed initial thematic updates, removal, reloading under the same name, low-level layer replacement and destruction. Keep [loadMesh](../../../autk-map/src/api.ts#L191) component-addressable. Raster cells, tiles and terrain samples have separate addressing. |
| **Map inputs and outputs** | Cover [click, gesture hit and hover](../../../autk-map/src/types-events.ts#L46), [tooltip and API hover](../../../autk-map/src/map.ts#L1478), [selection and visibility](../../../autk-map/src/map.ts#L1750), and their clear paths. Keep component masks in [vector](../../../autk-map/src/layer-vector.ts#L392) and [sprite](../../../autk-map/src/layer-sprite.ts#L188) layers. Verify border, outline, terrain surface, width and skip updates follow the same component. |
| **Map GPU and thematic data** | [Triangles](../../../autk-map/src/pipeline-triangle-picking.ts#L300), [sprites](../../../autk-map/src/pipeline-sprite-picking.ts#L96) and [lines](../../../autk-map/src/pipeline-polyline.ts#L134) encode component + 1, reserving zero for a miss. Verify [component limits and picking](MAP-PICKING.md). [Thematic updates](../../../autk-map/src/map.ts#L1136) use complete IDs or source positions. Test reordered IDs, partial IDs, missing values, duplicate errors and rollback. Positional fallback requires aligned input. |
| **Plot** | Preserve [source IDs](../../../autk-plot/src/types-plot.ts#L6), registered transforms, filters, sorting, top-K, grouped marks, selection shares, brush replay and hover. Check [collection replacement and rollback](../../../autk-plot/src/plot-base-interactive.ts#L232). Keep valid off-page IDs. Use the same IDs for selection arrays and share keys. Retain only compatible series. |
| **DB** | [Import](../../../autk-db/src/use-cases/load-geojson/use-case.ts#L85) and [update](../../../autk-db/src/use-cases/update-table/use-case.ts#L66) repeat ID generation and validation. Keep [GeoJSON ID validation](DB-KEYS.md) separate from session allocation. Generated IDs belong to the import. [Vector export](../../../autk-db/src/use-cases/get-layer/queries.ts#L36) has no explicit ordering guarantee. Check cropping, replacement, grouped buildings and per-element OSM export. Use typed domain IDs in [selectionSql](../../../autk-db/src/selection-sql.ts#L188). |
| **Compute** | Verify [per-row results](../../../autk-compute/src/pipelines/gpgpu/gpgpu.ts) preserve feature order. [Viewpoint samples](../../../autk-compute/src/pipelines/render/viewpoint.ts) carry `collectionIndex` through skipped inputs. Window samples index the window collection. For [object aggregation](../../../autk-compute/src/pipelines/render/render.ts), check layer-qualified keys, missing properties, string coercion and duplicate errors. Check [mesh ownership](COMPUTE-AGGREGATION.md) before grouping. |
| **UI and persistence** | Keep [linked](../../../autk-ui/src/coordination/linked.ts) generic. Follow the [selection restoration plan](SELECTION-RESTORATION.md). Disconnect old listeners, clear invalid position state before replay, and restore durable keys after the new mapping is ready. Exercise URL history, delayed view mounting, hover echoes and data revision changes. |
| **Distribution and examples** | Check core and map declarations, [umbrella namespaces](../../../autk/src/index.ts), subpath imports, packed ESM and CommonJS consumers, README and TypeDoc examples. Audit [linked views](../../../gallery/src/autk-ui/linked-map-plot.ts), [saved brushes](../../../gallery/src/autk-ui/reproducible-view.ts), [mesh scoring](../../../gallery/src/autk-map/compute-render-osm-view-score.ts), [map tutorial](../../../tutorial/map.html) and [Urbane walkthrough](../../../tutorial/urbane.html). |

### Files likely to change

Paths are relative to each package's `src/` directory. These are implementation candidates. The table above also covers code that can keep its current representation and needs regression tests.

| Package | Primary files | Change |
| --- | --- | --- |
| `autk-core` | New `feature-identity.ts`, [event-emitter.ts](../../../autk-core/src/event-emitter.ts#L20), [index.ts](../../../autk-core/src/index.ts), [triangulator-windows.ts](../../../autk-core/src/triangulator-windows.ts#L107) | Own the shared allocator, enriched feature type, validation and snapshot resolver. Assign window identities and preserve the parent relationship. Check [reprojection](../../../autk-core/src/reproject-geojson.ts#L55) and [building normalization](../../../autk-core/src/building-feature.ts#L46) already copy the field. |
| `autk-map` | `api.ts`, `types-events.ts`, `map.ts`, `map-picking.ts`, `layer.ts`, `index.ts` | Bind one resolver to each vector layer. Translate public IDs to source offsets and components. Handle selection, hover, tooltip, direct hits, hidden features and removal. Expose explicit component access for raw meshes. |
| `autk-plot` | `plot.ts`, `plot-base-data.ts`, `plot-base-interactive.ts`, `types-events.ts`, `types-provenance.ts`, `types-plot.ts`, `index.ts` | Use `AutkId` throughout transforms, selection, share keys, events and provenance. Pass `plot.selection` directly to `plot.provenance.direct()`. Resolve IDs with `FeatureIndex` only when accessing a source array. |
| `autk-db` | `db.ts`, `interfaces.ts`, `use-cases/{load-geojson,update-table,get-layer}/{use-case,queries}.ts`, [spatial-join/queries.ts](../../../autk-db/src/use-cases/spatial-join/queries.ts#L424), `use-cases/load-osm-layer/use-case.ts` | Add an internal integer column separate from SQL `id` and `geojson_id`. Carry it through import, staging, replacement, root-preserving joins and export as a top-level JSON number named `autkId`. Exclude it from analytic properties. Keep IDs across repeated reads of existing rows. Allocate IDs once per session for older tables and OSM records. |
| `autk-compute` | `api.ts`, `compute-gpgpu.ts`, `compute-render.ts`, `viewpoint.ts` | Snapshot identity before dispatch. Preserve it on returned features and retain parent links for window outputs. Keep shader indices compact. |
| `autk-ui`, `autk` | [linked.ts](../../../autk-ui/src/coordination/linked.ts), [umbrella exports](../../../autk/src/index.ts), [.github/scripts/test-packages.mjs](../../../.github/scripts/test-packages.mjs#L103) | Verify existing generic channels and namespace exports. Add packed consumer tests for shared allocation across entry points. Update docs and examples. |

### Migration scope

The [use-case impact report](USECASE-IMPACT.md) compares two migration prototypes across seven apps. Keeping the existing lookups adds 22 lines. Consolidating Urban Pulse's lookups saves 33 lines overall.

A static scan found 30 use-case source files, 25 gallery files, three tutorial pages and 59 test files referencing selection events, interaction setters, `autkIds` or `SelectionShares`. These counts indicate review scope. Some handlers simply forward IDs. The scan covered TypeScript and HTML and excluded the generated built-in plot templates. Review feature constructors and SQL separately.

- **Array access.** Migrate [Niterói time series](../../../usecases/src/niteroi/plot.ts#L37), [Urbane building picks](../../../usecases/src/urbane/src/app.ts#L319), [Pulse beat rows](../../../usecases/src/pulse/plot.ts#L219), [Chronicles map picks](../../../usecases/src/chronicles/map.ts#L124), [TaxiVis neighborhood codes](../../../usecases/src/taxivis/state.ts#L97), [Shadows building picks](../../../usecases/src/shadows/src/app.ts#L128) and [gallery tooltips](../../../gallery/src/autk-map/building-picking.ts#L87).
- **State and custom plots.** Inspect [saved brush URLs](../../../gallery/src/autk-ui/reproducible-view.ts#L123), [Provenance shares](../../../usecases/src/provenance/app.ts#L156), [matrix cells](../../../usecases/src/chronicles/matrix-plot.ts#L101) and [custom transforms](../../../usecases/src/provenance/moving-average.ts#L48). Convert legacy positions only when the original dataset and order are known. Otherwise clear the obsolete selection.
- **Custom SQL.** Carry the reserved `__autk_feature_id` column through projections that preserve source rows. A projection that drops it produces new session IDs when its results are loaded as a layer.
- **Packaging.** Update affected dependencies and peer ranges together. A consumer combining a positional plot with an ID-based map could highlight the wrong object. Exercise direct, subpath, umbrella and independently bundled builds together.

Pulse now shares one [domain index](../../../usecases/src/pulse/selection.ts) across its maps, ranks and similarity results. The [pilot measurements](USECASE-IMPACT.md#step-4-results) distinguish the implemented changes from the earlier estimates.

## Implementation roadmap

1. **Core and compatibility fixtures — Complete.** Verified locally on `feat/autkId`.
   - [Core tests](../../../autk-core/test/feature-identity.test.ts) cover fresh, mixed, frozen and previously enriched features, zero, invalid and duplicate IDs, repeated references, atomic failure, range reservation and all four lookups on reordered subsets.
   - [Packed consumer checks](../../../.github/scripts/test-packages.mjs) compile map, plot and provenance calls with branded IDs and reject plain offsets under Bundler, Node16 and NodeNext resolution.
   - [Runtime fixture](../../../.github/scripts/feature-identity-consumer.mjs) loads a second copy of core, sends a reserved range to a worker, tests exhaustion in that worker and checks that source objects can be garbage-collected while dense and sparse indexes remain usable.
   - [WebGPU picking](../../../autk-map/test/render-order.webgpu.ts) selects and clears a feature with ID `2 ** 40 + 7` through the production picking pipeline.
   - To repeat the checks, run `npx vitest run autk-core/test`, `make build`, `npm run pack:packages`, `npm run test:packages` and `node autk-compute/test/run-webgpu.mjs /autk-map/test/render-order.webgpu.ts`.
2. **DB and compute round trips — Complete.** Verified locally on `feat/autkId`.
   - [DuckDB tests](../../../autk-db/test/feature-identity.test.ts) cover repeated reads, legacy tables with duplicate user-defined `rowid` values, independent connections, clipping, reprojection, spatial joins and replacement. [Custom SQL](../../../autk-db/REFERENCE.md#feature-identity-in-duckdb) must carry `__autk_feature_id` to preserve source rows.
   - [Matched updates](../../../autk-db/test/building-roundtrip.test.ts) keep stored IDs and reject invalid or conflicting supplied IDs. Independent imports without IDs receive fresh identities in the same runtime. Separate runtimes have independent allocators, as verified by the Stage 1 worker fixture.
   - [Window viewpoints](../../../autk-compute/test/pipelines/render/building-window-viewpoints.test.ts) have individual IDs and retain the parent’s `sourceAutkId`. [Object aggregation](COMPUTE-AGGREGATION.md) uses layer-qualified IDs by default and validates mesh ownership.
   - Run `npx vitest run --maxWorkers=1 autk-core/test autk-db/test autk-compute/test` and `node autk-compute/test/run-webgpu.mjs`. The Chrome tests reverse inputs during GPGPU and render dispatch and check output identity.
3. **Map and plot boundaries — Complete.** Verified locally on `feat/autkId`.
   - The [A/B/C WebGPU test](../../../autk-map/test/render-order.webgpu.ts) links a map with a missing middle geometry to a plot ordered C/A. It checks hover, tooltip, click, direct hit, hiding, restoration and clearing in both views.
   - [Picking tests](../../../autk-map/test/picking-skipped.test.ts) cover multipart points, the 24-bit limit and stale click and hover results after a layer or its picking revision changes. [Map update tests](../../../autk-map/test/on-demand-rendering.test.ts) verify that failed updates preserve the index, thematic values and selection.
   - [Sorted marks](../../../autk-plot/test/feature-identity.browser.ts) retain the brush, hover and selection after a failed replacement. [Grouped marks](../../../autk-plot/test/grouped-line.browser.ts) carry shares keyed by session ID across reordered inputs and subsets.
   - Run `npx vitest run autk-map/test autk-plot/test`, `npm run test:browser -w autk-plot` and `node autk-compute/test/run-webgpu.mjs /autk-map/test/render-order.webgpu.ts`.
4. **Application migration — Complete.** Verified locally on `feat/autkId`.
   - [Niterói](../../../usecases/test/niteroi-identity.webgpu.ts) preserves `__autk_feature_id` through its temperature projection. Chrome checked 8,603 road identities through GPU regression and all 24 chart values for a picked road against the spatial join.
   - [Pulse](../../../usecases/test/browser/urban-pulse-brush-pipeline.browser.ts) carries one session ID per pulse into maps, ranks and similarity results. Saved brushes restore by city-qualified key after reordering and reallocation.
   - [Chronicles](../../../usecases/test/browser/urban-chronicles-matrix.browser.ts) keeps the selected location across pages and identifies each cell by location and year. Histogram brush geometry follows consecutive bin positions even with sparse IDs.
   - See [measurements and commands](USECASE-IMPACT.md#step-4-results) for the validation, memory, conversion and browser update trials.
5. **Coordinated 5.1.0 release.** Publish migration examples for direct indexing, custom transforms, saved state and frozen data. Run `make verify`, `make package-validate`, `npm run test:browser -w autk-plot`, `npm run test:browser -w usecases` and the map and compute WebGPU fixtures. Verify packed consumers before release.
