# What five research applications teach us about Autark

The gallery, tutorial, and use cases now use the optional Autark Vite plugin for DuckDB asset resolution. Urban Chronicles starts DuckDB on its overview. [Deployment update](01-PACKAGE-FOUNDATION.md)

[Detailed usage and gap analysis](AUTARK-USAGE.md) · [API inventory by source file](PAPER-APP-API.md) · [Original paper-app study](PAPER-APPS.md)

**Autark already gives developers a common foundation for urban visual analytics. Its biggest opportunity is to simplify the work of keeping queries, maps, plots and saved state consistent as data changes.** The goal is for application authors to spend more of their effort on the research contribution of each paper.

Each section links to a design report with source evidence, code examples, proposed APIs and a staged implementation plan. Examples labeled as proposals describe future interfaces. TypeScript declarations in these sketches illustrate call signatures and require an implementation before use.

## How to read the classifications

| Classification | What it means |
| --- | --- |
| **Library defect** | An existing Autark API fails its documented or established contract under supported inputs and configuration. |
| **Missing library capability** | The public API lacks a reusable operation. The owner of the relevant package can evaluate it as a feature. |
| **Library usability gap** | Autark already supplies the underlying mechanism. Documentation, an adapter or a supported entry point could make it easier to use. |
| **Application implementation issue** | A demo's code, configuration, data handling or test fixture needs a correction. The demo workspace owns that fix. |

The reports also identify responsibilities that belong to the application, such as analytical policy, and evidence still needed for a proposal. Labels distinguish observed failures from conditional proposals and unmeasured effects. The documented failures in this study do not establish a library defect.

**The DuckDB startup failure belongs to the demo deployment.** The original production build placed worker and WASM files in a custom directory. Three apps used the documented sibling lookup, while TaxiVis and Chronicles used the public `assetBaseUrl` option successfully. The demo configuration has since been corrected. A clearer deployment recipe is a separate usability improvement for `autk-db`. [Package foundation](01-PACKAGE-FOUNDATION.md#finding-ownership)

## 1. Five very different applications use the same foundation

[Design report 1 — Package boundaries and production deployment](01-PACKAGE-FOUNDATION.md)

TaxiVis, Urbane, Urban Pulse, Urban Chronicles (PLUTO) and Shadows all use five foundational packages. The [usage inventory](AUTARK-USAGE.md#measured-use) spans 79 TypeScript files, 18,176 lines and 485 resolved Autark method call sites.

| Package | Adoption | Main contribution |
| --- | --- | --- |
| `autk-core` | 5 of 5 | Shared representations, geometry, coordinate transformations and color |
| `autk-db` | 5 of 5 | Spatial data management and querying |
| `autk-map` | 5 of 5 | Interactive spatial visualization |
| `autk-plot` | 5 of 5 | Analytical visualization and custom plots |
| `autk-ui` | 5 of 5 | Application state, URL persistence and interaction |
| `autk-compute` | 1 live analysis and 1 reference path | Scientific GPU computation |
| `autk` | 0 direct imports | Convenience entry point for the other packages |

That convergence supports the modular architecture. The apps provide limited evidence about the umbrella package because they import the individual libraries directly.

## 2. Repeated coordination code is the clearest opportunity

[Coordination issue index](02-COORDINATION.md)

| Responsibility | Apps | What recurs |
| --- | ---: | --- |
| Translate stable IDs into visualization positions | 5 | Independent mappings for neighborhoods, sites, pulses, lots and buildings |
| Serialize cameras | 5 | One shared helper outside the published packages |
| Manage asynchronous updates | 5 | Different combinations of freshness checks, scheduling and revisions |
| Serialize spatial selections | 3 | Separate formats for regions, flows and edits |
| Restore plot brushes | 3 | Two apps reconstruct chart scales or bin edges |
| Manage intermediate database results | 3 | Short-lived outputs and longer-lived caches |
| Compile analytical filters into SQL | 2 | Range, category and Boolean predicates |
| Resolve building heights | 2 | App-specific tag handling plus shared massing logic |

The distinction between [independent implementations and shared helpers](AUTARK-USAGE.md#recurring-work) matters. Five camera consumers indicate demand for a supported adapter. Five different feature mappings point to an opportunity to eliminate repeated implementation work.

## 3. Shared analytical concepts can simplify entire workflows

[Design report 3 — Analytical workflows and SQL predicates](03-ANALYTICAL-WORKFLOWS.md)

A selected object might appear as a database identifier, a map position, a plot mark, a brush extent, a SQL predicate and a URL parameter. After sorting or filtering, the same position can refer to another object. Developers currently maintain many of these relationships.

[TaxiVis](AUTARK-USAGE.md#taxivis) shows what a stronger contract can accomplish. A map gesture becomes an editable `NamedSelection` that `selectionSql` can compile for the database. Similar opportunities include a reversible feature index, typed filter expressions, explicit selection restoration, spatial measurements with units and temporal domains for recurring intervals.

Use [session identities](coordination/AUTK-ID.md#session-identity) for linked interactions, resolve them locally through the source positions and preserve domain keys for independent datasets and saved state.

## 4. Plot extensibility is working and needs stronger public interaction APIs

[Design report 4 — Plot interactions and brush restoration](04-PLOT-INTERACTIONS.md)

Three applications registered seven specialized plots. TaxiVis added histogram and time-series views, Urban Pulse added beat and similarity views, and PLUTO added a matrix, footprint history and lineage timeline.

The strongest evidence for improvement comes from the work around those charts. PLUTO reconstructs symlog scales and inspects rendered SVG bars to restore filters. Urbane reads private D3-bound data to identify a clicked axis label.

Prioritize data-space brush replay, scale conversion and typed axis events. Evaluate reusable pagination, navigation and plot configuration updates as more consumers emerge. Keep scientific marks easy to implement as extensions.

## 5. Compute has the most room to expand into new research tasks

[Design report 5 — Feature sets, visibility and GPU resources](05-COMPUTE.md)

[Urbane](AUTARK-USAGE.md#urbane) runs scoring and sampled rendering through Autark pipelines. [Shadows](AUTARK-USAGE.md#shadows) reuses Core meshes and uses all [three Compute modes](05-COMPUTE.md) for directional rendering, temporal reconstruction and source attribution.

At the original audit, the Shadows engine contained 2,874 TypeScript lines, about 59% of the app. That figure includes research logic, reference code and experiments. Only part of it is a candidate for reuse.

Evaluate depth rendering, persistent GPU resources, batched viewpoints, per-object pixel coverage, aggregation and reusable visibility operations. First test the existing `GpuPipeline` helpers and measure setup, upload, execution and readback costs. Keep choices about sampling, attribution and scientific metrics explicit.

## 6. UI can reduce the cost of coordinating analytical workspaces

[Design report 6 — Workspace state, scheduling and URL compatibility](06-WORKSPACE-UI.md)

| App | Source area inspected | TS lines |
| --- | --- | ---: |
| Urbane | UI | 577 |
| Urban Pulse | UI | 761 |
| PLUTO | Main entry and coordination | 1,537 |
| Shadows | UI | 993 |
| TaxiVis | Panels, time controls, workspace and event wiring | 688 |

These files include domain behavior and differ in scope. Their sizes identify places to investigate. The recurring responsibilities include linked views, reactive filters, persistence, asynchronous execution, loading and error feedback, dynamic controls and cleanup.

Build on `choices`, `linked`, `Latest`, `Opening` and URL codecs while preserving framework independence. A useful first step is to distinguish suppressing stale results from scheduling pending work and serializing access to a database workspace.

## 7. Common measurement rules can improve scientific correctness

[Design report 7 — Distance, building heights and time](07-MEASUREMENT.md)

**Distances.** At the Manhattan test point, an eastward offset of 300 units in the default workspace projection spans about 227 meters on a local UTM grid. Urbane and Urban Pulse both use projected proximity radii. Make the measurement basis explicit and compare actual query membership before changing any defaults.

**Building heights.** Urbane, Shadows and the shared massing helper interpret metadata that core also interprets during triangulation. A public resolver would let analyses use the same effective heights as the rendered mesh. Each application could still choose how to handle missing values.

The [technical analysis](AUTARK-USAGE.md#where-the-public-contracts-stop) documents the projection example and a concrete difference in the treatment of negative minimum levels.

## 8. Use the applications as a continuing design benchmark

[Design report 8 — Application benchmarks and release decisions](08-BENCHMARKS.md)

| Application | Capability to evaluate |
| --- | --- |
| TaxiVis | Visual querying and coordinated filtering |
| Urbane | Multi-criteria analysis and GPU computation |
| Urban Pulse | Spatiotemporal analysis and custom visualizations |
| Urban Chronicles (PLUTO) | Historical exploration and hierarchical data |
| Shadows | Advanced geometry and scientific computation |

For each proposed feature, preserve a representative task and its expected results. Compare application code removed, library code added, duplicated rules eliminated, private APIs avoided, migration effort, latency and memory. Time matched implementation tasks to establish whether development becomes faster. The current study establishes a baseline for that work and provides no percentage estimate of time saved.

## Recommended roadmap

| Priority | Focus | First candidates |
| --- | --- | --- |
| **P0** | Correctness and shared foundations | Stable feature identity, building height resolution, explicit distance measurements, supported camera and geometry codecs |
| **P1** | Analytical workflows | Typed predicates, data-space brush replay, linked selections, request scheduling and scoped database resources |
| **P2** | Scientific computing | Depth and visibility operations, GPU resource reuse, temporal and spatial computation primitives |

The [implementation roadmap](AUTARK-USAGE.md#library-roadmap) gives individual pilots and acceptance tests. Verify a round trip from map to plot and back with an omitted feature. Then exercise session IDs in Pulse and the paged PLUTO matrix.

### How to sequence the work

| Stage | First deliverable | Evidence needed to continue |
| --- | --- | --- |
| Establish a baseline | [Built-page smoke tests](01-PACKAGE-FOUNDATION.md) and [paired task fixtures](08-BENCHMARKS.md) | Confirm that each task reaches real data and record existing failures independently. |
| Extract small shared rules | [Feature positions and keys](coordination/AUTK-ID.md) and [building height resolver](07-MEASUREMENT.md) | Verify positions after geometry omissions, keys after reordering and part elevations against the current mesh. These can proceed independently. |
| Restore a complete query | [Typed predicates](03-ANALYTICAL-WORKFLOWS.md), [data-space brushes](04-PLOT-INTERACTIONS.md) and [workspace adapters](06-WORKSPACE-UI.md) | Reopen a saved filter after resizing and verify the same underlying rows, chart context and final UI state. |
| Evaluate new scientific operations | [Explicit distance basis](07-MEASUREMENT.md) and [pixel coverage and depth reuse](05-COMPUTE.md) | Compare new measurements to independent references. Report any intentional change separately from performance improvements. |
