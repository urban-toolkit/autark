<div align="center">
  <img src="https://raw.githubusercontent.com/urban-toolkit/autark/main/.doc/images/logo.svg" alt="Autark Logo" height="120" />

  <h1>@urban-toolkit/autk-core</h1>

  <p><strong>Shared runtime, CRS reprojection, geometry, camera, and color utilities for Autark.</strong></p>

  <p>
    <a href="https://autarkjs.org/">Website</a> ·
    <a href="https://autarkjs.org/introduction.html">Docs</a> ·
    <a href="https://autarkjs.org/gallery/">Examples</a> ·
    <a href="https://autarkjs.org/demo-apps/">Demo Apps</a> ·
    <a href="https://arxiv.org/abs/2604.20759">Paper</a>
  </p>
</div>
<br>

**`@urban-toolkit/autk-core`** provides the shared low-level primitives used across all Autark packages, including Proj4js CRS transformations, named spatial selections, color maps, camera math, and polygon triangulation.

## Installation

```bash
npm install @urban-toolkit/autk-core
```

ESM, CommonJS, and browser-script builds are supported.

## Usage

Register a custom projection, reproject a GeoJSON collection into Autark's default metric workspace CRS, and generate a sequential color map:

```ts
import {
  ColorMap,
  ColorMapInterpolator,
  DEFAULT_WORKSPACE_CRS,
  registerCrs,
  reprojectFeatureCollection,
} from '@urban-toolkit/autk-core';

// Register a custom projected CRS (PROJ or WKT) and reproject GeoJSON
registerCrs('MY:UTM23S', '+proj=utm +zone=23 +south +datum=WGS84 +units=m +no_defs');
const projected = reprojectFeatureCollection(utmGeojson, 'MY:UTM23S', DEFAULT_WORKSPACE_CRS);

// Build a 16-bin Viridis palette over a numeric domain
const palette = ColorMap.getColorMap(ColorMapInterpolator.SEQ_VIRIDIS, 16, [0, 100]);

console.log(projected.features.length, palette.length);
```

## Filtering records

Use `parseFilter` once per expression, then `evaluateFilter` for each candidate row. The caller chooses the records and maps logical names to values. Only `true` selects a record.

```ts
import { parseFilter, evaluateFilter } from '@urban-toolkit/autk-core';

const filter = parseFilter({
    op: 'and',
    terms: [
        { op: 'range', field: 'area', min: 2000, max: 5000 },
        { op: 'not', term: { op: 'in', field: 'use', values: ['09'] } },
    ],
}, { area: 'number', use: 'string' }, { nulls: 'sql' });

const rows: Record<string, unknown>[] = [
    { area: 2500, use: '01' },
    { area: 3000, use: null },
];
const matches = rows.filter(row =>
    evaluateFilter(filter, { read: field => row[field] }) === true
);
```

- `sql` preserves unknown (`null`) through negation. The example selects only the first row. With `false-at-leaf` the missing membership test becomes false before negation and both rows qualify.
- Use `==` and `!=` for typed scalar equality, `<`, `<=`, `>` and `>=` for numbers, and `in` or `not-in` for nonempty lists of strings or numbers. Use `is-null` and `is-not-null` for missing data. Numeric ranges require at least one bound and default to closed endpoints. Set `lower` or `upper` to `'open'` to exclude that endpoint.
- Combine leaves with `and` or `or` over `terms`, or `not` over one `term`. A negative leaf such as `not-in` gives false for missing data under `false-at-leaf`. Explicitly negating `in` gives true in that case.
- An `ids` leaf matches session feature IDs. Pass the current `autkId` alongside `read`, including for an empty ID list, which matches nothing. Use IDs from the same population. Keep session IDs out of durable links.
- Supply an own field schema and an explicit policy. Wrong scalar types and nonfinite numbers throw. Parsed filters are immutable. For portable attribute filters, serialize `filter.expression` and parse it again with trusted field types and policy. Limits are 64 levels, 4,096 nodes, and 1,000,000 total literal values.

## Editing identified features

Use `applyCollectionChanges` to preview a batch of property edits in memory. The application chooses whether to persist the result. The source must already have unique session IDs. Assign them once at ingestion if needed.

```ts
import { applyCollectionChanges, FeatureIndex, type PropertyEdit } from '@urban-toolkit/autk-core';

const index = new FeatureIndex(buildings);
const id = index.idAt(0);
if (id === undefined) throw new Error('No building to edit');

const changes: PropertyEdit[] = [
    { op: 'set', id, path: ['compute', 'score'], value: 0.8 },
    { op: 'unset', id, path: ['draft'] },
];
const { collection: preview, summary } = applyCollectionChanges(buildings, changes);
console.log(summary.affectedIds, summary.changedProperties);
```

- Each path is a list of literal keys under `feature.properties`. `['compute.score']` addresses one key and `['compute', 'score']` addresses two levels. Setting `null` keeps a key. Unsetting removes it.
- Sets can create missing object parents, including a null GeoJSON properties container. Existing nulls, scalars, and arrays are leaves. Replace an array as one value.
- Invalid targets, nonfinite or non-JSON values, and overlapping paths on the same feature reject the batch. No write modifies the input. No-op batches return the original collection.
- Treat the base and result as immutable snapshots. Unchanged features, geometry, and untouched property branches are shared. The summary describes structural changes. Even with `geometryChanged: false`, changing a height property may require rebuilding a mesh.

## Documentation

- [Technical Reference](https://github.com/urban-toolkit/autark/blob/main/autk-core/REFERENCE.md)
- [Documentation](https://autarkjs.org/introduction.html)
- [Examples Gallery](https://autarkjs.org/gallery/)
- [Demo Apps](https://autarkjs.org/demo-apps/)

## License and acknowledgements

Autark is licensed under the [MIT License](https://github.com/urban-toolkit/autark/blob/main/LICENSE). Copyright (c) 2026 Autark.
Third-party dependencies, datasets, imagery, and other third-party assets remain subject to their respective licenses and attribution requirements.

Autark is developed by a team of researchers from UFF, FGV, NYU, and UIC.

<p>
  <img src="https://raw.githubusercontent.com/urban-toolkit/autark/main/.doc/images/uff.svg" alt="UFF" height="36">
  &nbsp;&nbsp;&nbsp;&nbsp;
  <img src="https://raw.githubusercontent.com/urban-toolkit/autark/main/.doc/images/fgv.svg" alt="FGV" height="22">
  &nbsp;&nbsp;&nbsp;&nbsp;
  <img src="https://raw.githubusercontent.com/urban-toolkit/autark/main/.doc/images/nyu.svg" alt="NYU" height="38">
  &nbsp;&nbsp;&nbsp;&nbsp;
  <img src="https://raw.githubusercontent.com/urban-toolkit/autark/main/.doc/images/uic.svg" alt="UIC" height="36">
</p>

Autark is part of [OSCUR](https://oscur.org/), the Open-Source Cyberinfrastructure for Urban Computing project, supported by the National Science Foundation under Awards [#2411221](https://www.nsf.gov/awardsearch/show-award/?AWD_ID=2411221), [#2411222](https://www.nsf.gov/awardsearch/show-award/?AWD_ID=2411222), and [#2411223](https://www.nsf.gov/awardsearch/show-award/?AWD_ID=2411223), with additional support from CNPq and FAPERJ. Any opinions, findings, and conclusions or recommendations expressed in this material are those of the authors and do not necessarily reflect the views of the National Science Foundation or other funding agencies.

<a href="https://oscur.org/"><img src="https://raw.githubusercontent.com/urban-toolkit/autark/main/.doc/images/oscur-logo-gray.png" alt="OSCUR: Open-Source Cyberinfrastructure for Urban Computing" width="220"></a>
