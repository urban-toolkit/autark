# Autark 5.0.0-rc.3 — Release & Migration Notes

Status: **release candidate (prerelease, not yet published)**. All six coordinated packages will be published together under the `next` npm dist-tag at version `5.0.0-rc.3` without moving stable `latest`:

- `@urban-toolkit/autk-core`
- `@urban-toolkit/autk-db`
- `@urban-toolkit/autk-compute`
- `@urban-toolkit/autk-map`
- `@urban-toolkit/autk-plot`
- `@urban-toolkit/autk` (umbrella package)

```bash
npm install @urban-toolkit/autk@5.0.0-rc.3
# or via the prerelease dist-tag:
npm install @urban-toolkit/autk@next
```

`5.0.0-rc.3` is a focused patch release candidate fixing a multi-bundle CRS registration regression introduced in `5.0.0-rc.2`. For prior `5.0.0` release notes and the full `4.1.1 → 5.0.0` migration guide, see [RELEASE-5.0.0-rc.2.md](RELEASE-5.0.0-rc.2.md) and [RELEASE-5.0.0-rc.1.md](RELEASE-5.0.0-rc.1.md).

---

## Changes Since 5.0.0-rc.2

### `@urban-toolkit/autk-core`
- **Per-copy `proj4` CRS registration (#158):** `registerCrs()` now treats a CRS recorded in the process-shared `globalThis` registry as complete only when the current bundle copy's own `proj4.defs(name)` also defines it. Pages that load multiple independent bundles each carrying their own `proj4` instance (such as multiple `anywidget` / `pyautark` widgets in a JupyterLab notebook) now register `EPSG:3395` in every copy, fixing missing basemaps after the first widget while still rejecting conflicting CRS redefinitions across copies.

---

## Release Verification Checklist (5.0.0-rc.3)

- [x] Coordinated `5.0.0-rc.3` manifests, internal dependencies, and root lockfile prepared via `prepare-release.mjs`.
- [x] `make lint`, `make typecheck`, and workspace builds passed locally.
- [x] `npm run pack:packages` and `npm run test:packages` (isolated npm consumer, Bundler/Node16/NodeNext typechecks, Vite browser bundle, and standalone package installs) passed locally.
- [x] `autk-core` and `autk` release tests passed locally.
- [ ] Release commit CI succeeded and exact artifacts staged under npm dist-tag `next` (not `latest`).
- [ ] Maintainer approved all six npm stages with 2FA.
- [ ] Public integrity, provenance, `next` dist-tag, six Git tags, and GitHub Prerelease (`make_latest: 'false'`) verified.
- [ ] `NPM_RELEASE_ENABLED` restored to `false`.

Publication follows the [staged release procedure](NPM-RELEASE.md). Do not move stable `latest` until a separately verified `5.0.0` release is approved.
