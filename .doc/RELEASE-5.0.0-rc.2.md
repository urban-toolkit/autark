# Autark 5.0.0-rc.2 — Release & Migration Notes

Status: **release candidate (prerelease, not yet published)**. All six coordinated packages will be published together under the `next` npm dist-tag at version `5.0.0-rc.2` without moving stable `latest`:

- `@urban-toolkit/autk-core`
- `@urban-toolkit/autk-db`
- `@urban-toolkit/autk-compute`
- `@urban-toolkit/autk-map`
- `@urban-toolkit/autk-plot`
- `@urban-toolkit/autk` (umbrella package)

```bash
npm install @urban-toolkit/autk@5.0.0-rc.2
# or via the prerelease dist-tag:
npm install @urban-toolkit/autk@next
```

`5.0.0-rc.2` addresses early `rc.1` consumer feedback, integrates PRs `#155`, `#156`, and `#157`, adds the Urban Pulse first-draft case study, streamlines package READMEs with OSCUR acknowledgements, and polishes minor API and documentation rough edges. For the full `4.1.1 → 5.0.0` breaking changes and migration guide, see [RELEASE-5.0.0-rc.1.md](RELEASE-5.0.0-rc.1.md).

---

## Changes Since 5.0.0-rc.1

### `@urban-toolkit/autk-core`
- **Dual-load CRS registration safety:** Backed `registeredDefinitions` with a process-shared `Symbol.for('@urban-toolkit/autk-core/registered-crs-definitions')` map on `globalThis` and accepted matching `proj4.defs(name)?.projStr` entries. Loading both ESM and CommonJS copies of `autk-core` in one process (for example, under `tsx`) no longer throws `Cannot redefine registered CRS EPSG:3395.`, while conflicting redefinitions still throw.
- **Camera `pitch()` documentation:** Clarified `Camera.pitch()` and `CameraMotion.pitch()` JSDoc to match runtime sign behavior (negative values tilt upward toward the horizon; positive values tilt downward).

### `@urban-toolkit/autk-db`
- **Accurate `DECIMAL` values in `rawQuery` and `getTable` (#156):** Added `rowsToPlain()` to apply Arrow schema `scale` to top-level `DECIMAL` columns so queries such as `SELECT 2.5 AS x` or `VALUES` tables return JavaScript numbers (`2.5`) instead of unscaled digit strings (`"25"`).
- **Workspace extent clipping docs:** Documented in `loadCsv()`, `loadJson()`, and `loadGeojson()` JSDoc that spatial tables participate in the active workspace extent when another geometry layer was loaded first (use `setWorkspace()` for an independent extent).
- **Vite dev server note:** Documented `optimizeDeps.include: ['@urban-toolkit/autk-db > @turf/turf']` for Vite apps that exclude `@urban-toolkit/autk-db` from dependency pre-bundling.

### `@urban-toolkit/autk-map`
- **Lon/lat missing-`sourceCrs` warning (#157):** `loadCollection()` now logs a helpful `console.warn` (naming the layer and suggesting `sourceCrs: 'EPSG:4326'`) when the first origin-setting collection has bounds within `±180 × ±90` on a metric workspace (`EPSG:3395` / `EPSG:3857`) with `sourceCrs` omitted.
- **`fitBounds()` / `MapBounds` documentation (#157):** Clarified that bounds are in workspace CRS coordinates and pointed to `reprojectBounds()`.
- **`selectionColor` option:** Added `MapOptions.selectionColor` for fixing the color of automatically created selections and drawing previews, along with selection outline width tests.

### `@urban-toolkit/autk-plot`
- **Consistent numeric category key formatting (#155 + follow-up):** Added and exported `numberOfKey()` in `autk-plot` so `ticks.x.format` formats only canonical numeric category/bucket keys (`String(Number(key)) === key`, such as `"3"`, `"2020"`, `"0.25"`) across `barchart`, `stackedbar`, `linechart`, and `areachart`, while preserving zero-padded identifiers like `"00501"` and `"3.0"`. Applied formatted labels to `barchart` `<title>` tooltips as well; `ticks.x.label` retains priority.
- **`preserveBrushOnResize` option:** Added `PlotConfig.preserveBrushOnResize` for `width: 'auto'` plots to proportionally scale existing brush rectangles on resize without emitting selection events.
- **Config cleanup:** Removed unused `PlotConfig.labels.color`.

### Documentation, Packaging & Use Cases
- **README overhaul & OSCUR acknowledgements:** Updated the root and all six package READMEs with unified `autarkjs.org` branding, concise installation + standalone usage examples, `REFERENCE.md` technical docs, and a `License and acknowledgements` section crediting UFF, FGV, NYU, UIC, OSCUR (NSF Awards `#2411221`, `#2411222`, `#2411223`), CNPq, and FAPERJ.
- **Urban Pulse use case:** Added the first-draft Urban Pulse case study in `usecases/` and regenerated provenance lab built-in templates.

---

## Upgrade Notes (`5.0.0-rc.1` → `5.0.0-rc.2`)

- **Vite apps excluding `@urban-toolkit/autk-db`:** Add `'@urban-toolkit/autk-db > @turf/turf'` to `optimizeDeps.include` in `vite.config.ts` so Vite pre-bundles CommonJS transitive dependencies (`fast-deep-equal`).
- **Removed unused plot option:** Remove any `labels.color` property from `PlotConfig` objects (it had no effect in `rc.1`).
- **`autk-db` `DECIMAL` queries:** Callers that previously worked around unscaled `DECIMAL` strings from `rawQuery` (`RETURN_OBJECT`) or `getTable()` now receive scaled numbers directly.

---

## Release Verification Checklist (5.0.0-rc.2)

- [x] Coordinated `5.0.0-rc.2` manifests, internal dependencies, and root lockfile prepared via `prepare-release.mjs`.
- [x] `make lint`, `make typecheck`, and workspace builds passed locally.
- [x] `npm run pack:packages` and `npm run test:packages` (isolated npm consumer, Bundler/Node16/NodeNext typechecks, Vite browser bundle, and standalone package installs) passed locally.
- [x] `autk-core`, `autk-plot`, `autk-map`, `autk` release, and `usecases` lab-template unit/browser checks passed locally.
- [ ] Release commit CI succeeded and exact artifacts staged under npm dist-tag `next` (not `latest`).
- [ ] Maintainer approved all six npm stages with 2FA.
- [ ] Public integrity, provenance, `next` dist-tag, six Git tags, and GitHub Prerelease (`make_latest: 'false'`) verified.
- [ ] `NPM_RELEASE_ENABLED` restored to `false`.

Publication follows the [staged release procedure](NPM-RELEASE.md). Do not move stable `latest` until a separately verified `5.0.0` release is approved.
