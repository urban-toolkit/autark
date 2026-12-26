# Autark

Autark is a modular, serverless TypeScript toolkit for urban visual analytics. Researchers should be able to use each library independently and combine public APIs to reproduce an analysis.

Write all authored material in US English, including documentation, code comments, commits and pull requests.

## Project memory

- Read [MEMORY.md](MEMORY.md) at the start of each task. Check the relevant decisions and their sources before changing an API, example or workflow. Treat memory as context. Current instructions and verified behavior take precedence.
- When a task establishes a durable decision or a reusable lesson, update the relevant entry before finishing. Explain why it matters and link to the implementation, test or design document. Distinguish proposals from shipped behavior.
- Keep one short entry per topic. Replace superseded guidance, preserve unrelated edits from other branches and consolidate duplicates. Aim for roughly 200–300 lines in the root file. Skip routine status updates, chat transcripts, personal information, credentials and secrets.

## Module interoperability

- **All interoperability must use shared data contracts and public APIs.** Import packages by their published names, including during workspace development.
- Core has no Autark dependencies. It is the only Autark package that DB, Compute, Map, Plot and UI may depend on. UI has zero runtime dependencies.
- Each module owns its execution and exposes explicit operations and results. Keep modules independent of global application state.

## Shared data model

- Exchange vector data as GeoJSON `FeatureCollection` objects. Each feature represents one entity.
- Exchange rasters as georeferenced grids. Preserve spatial alignment and missing-value semantics.
- Make coordinate systems and measurement units explicit. Use a workspace projection appropriate for the analysis.

### Feature identity

**Feature identity belongs to the data. The top-level `feature.autkId` is the sole authoritative reference to a vector feature within an Autark session.**

- Use Core's `AutkId` for inputs, results, events, callbacks, provenance and extension APIs. IDs are nonnegative safe integers, unique within a collection. Zero is valid. Preserve the full value, including IDs above 32 bits.
- Make identity automatic in standard workflows. Establish it on the shared source before deriving views. Preserve IDs and source attributes through sorting, filtering, reprojection and enrichment. Assign fresh IDs to new entities and retain their provenance.
- Forward IDs unchanged between views of the same identified data. A building and its parts share one ID. Resolve hits to the building and deduplicate them. Grouped marks retain the IDs of all contributing features.
- Match independent sources and restore saved analyses using stable domain keys. Resolve those keys to current session IDs. Never substitute a source key, nested property or row number for an `autkId`.
- Centralize allocation, validation and common lookups in Core. Each module privately resolves IDs against its own representation. UI can forward selections without a runtime dependency. Keep SQL storage, mesh ownership and GPU packing in their owning modules.
- **Never expose positional feature identification, even to custom algorithm authors.** Never require callers to align rows, decode storage keys or manage translations. Numeric offsets are valid within raw arrays, rasters and meshes only as local addresses. If a feature workflow requires a translation, fix the owning public API.
- Validate once per operation whenever safe. Reuse the validated snapshot internally. Rebuild dependent lookups when membership, order, references or IDs change. A mutable collection's object identity alone cannot establish cache validity.
- Keep IDs, attributes, geometry, relationships and results consistent across asynchronous work. Capture the inputs an operation needs before yielding. Never combine data from different snapshots.
- Test feature workflows by ID with reordered and filtered inputs, ID zero, sparse and large IDs, and changes while work is pending. See the [feature identity release notes](.doc/RELEASE-NEXT.md#carry-identity-across-views) for migration guidance.

## Package responsibilities and design principles

All packages use the `@urban-toolkit` npm scope.

### `autk-core`

- Own shared data contracts, feature identity, spatial primitives and interaction protocols.
- Centralize geometry and coordinate transformations that must behave consistently across modules.
- Keep Core independent of rendering, database execution, user interfaces and application policy.

### `autk-db`

- Provide high-level operations for data ingestion, spatial queries and updates, with direct SQL access for advanced use.
- Encapsulate DuckDB-Wasm initialization, storage and query execution.
- Preserve feature identity and provenance across queries and apply workspace units and precision consistently.

### `autk-compute`

- Make GPU analytics, model training, rendering and raycasting accessible without manual WebGPU setup.
- Implement built-in algorithms with the same public workspace primitives available to external developers.
- Put reusable numerical, geometric and spatial operations in the workspace standard library.
- Keep intermediate results on the GPU when feasible. Transfer only requested results to the CPU.
- Keep domain-specific algorithms and research assumptions in applications.

### `autk-map`

- Provide standalone interactive 2D and 3D maps with built-in controls.
- Separate rendering, interaction and control presentation. Expose public operations and events so applications can supply alternative interfaces.
- Keep picking and highlighting consistent with visible geometry and feature identity.

### `autk-plot`

- Build composable charts and transformations through the public extension APIs.
- Preserve each source feature's contribution through grouping, aggregation and sampling.
- Follow D3 conventions. The domain describes data space and the range describes visual space.
- Expose visual state and interactions through public methods and typed events.

### `autk-ui`

- Own Autark's visual language, accessible controls, responsive layouts and interaction behavior.
- Build standard components from public primitives for state, interaction, layout and styling.
- Preserve component instances, focus and application state when adapting to available space.
- Make standard interfaces usable with default styles and minimal application CSS.

### `autk`

- Provide a single installation and re-export the six standalone packages.
- Never implement features, wrappers or integration adapters in the umbrella package.

## Applications and examples

- Applications compose public APIs and own authoritative data, analytical scope, domain logic, research assumptions, synchronization and persistence.
- Use Autark UI for standard controls and styling. Reserve application CSS for specialized visualizations and intentional customization.
- Keep gallery examples minimal, runnable and organized by the package that provides the main capability.
- Use research applications to demonstrate complete analytical workflows. Distinguish approximations from verified reproductions.

## Development workflow

Use npm workspaces with the repository's supported Node.js and npm versions. For a fresh checkout, run `npm ci` and `make build` from the repository root.

1. Inspect the owning package's public exports, tests and a real consumer. Confirm that the APIs you plan to use exist.
2. **Evaluate each new feature from an external developer's perspective.** Compose existing public APIs first. Extend the owning package's primitives when a concrete use case reveals a gap.
3. Keep changes focused. Follow existing TypeScript and formatting conventions, prefer explicit types and avoid unnecessary dependencies.
4. Keep modules cohesive and route equivalent entry points through one implementation. Remove code the change makes obsolete.
5. Update examples and documentation alongside API changes. Justify breaking changes and explain migration steps and effects on saved data.

## Testing and verification

- Add automated tests for every new feature or behavior change and a regression test for every bug fix.
- Follow the existing test structure, frameworks and naming conventions. Test public contracts in the owning package and integrations where modules are combined.
- **Validate analytical results against independent references.** Assess numerical accuracy, reproducibility and performance separately.
- Rebuild changed packages before testing consumers of compiled exports. Exercise browser and WebGPU behavior in the corresponding runtime.
- Batch related edits. Use `npm run test:dev` for iteration feedback and `npm run test:task` once when the requested task is complete. Use `-- --plan` to inspect either selection. Check the reported scope and add focused tests for uncovered behavior, especially browser and WebGPU interactions. Avoid repeating successful checks on unchanged inputs.
- Reserve `npm run test:plan` and `npm run test:affected` for reviewing or exercising the broader impact. Local development results never replace integration checks. Before opening or updating a PR, verify its committed revision against the latest target with `npm run check:pr` from a clean checkout.
- **No code should be pushed without successfully completing the locally reproducible verification required by its destination.** Run `npm run hooks:install` once per clone. Preserve existing hooks and integrate the [pre-push hook](test/check/pre-push) when necessary. Never bypass a failed check or use `--no-verify`.
- Use the [shared verification profiles](test/README.md#verify-before-pushing) for feature branches (`check:pr`), main (`check:main`) and release candidates or tags (`check:release`). Verify the proposed merge with main before a remote merge. A failed, missing or interrupted check blocks the push. Fix the cause and rerun. Local verification never authorizes a push or publication.
- Report results, checks you could not run and remaining limitations.

## Git and pull requests

- Keep the original `autark` checkout on `main`. Before starting independent work, check `git worktree list` and `git status`. Leave other agents’ checkouts intact.
- Each agent creates a dedicated branch and sibling worktree from local `main` for each independent task. From the `autark` root, run `git worktree add -b feat/<topic> ../autark-branch-<topic> main` with the same topic in both names. Report the branch and absolute folder path so the user can add it to VS Code.
- Edit files and run checks in that worktree. Reuse it when continuing the same task.
- Target `main` in pull requests and describe the motivation, changes and test results. Flag breaking changes and migration steps.
- Use Conventional Commits. Commit each verified PR as a single commit on the task branch, including its fixes, tests and documentation. Commit verified release fixes when complete. Otherwise commit only on explicit request.
- **Keep changes on the task branch until the user explicitly requests integration into `main`.** Applying a PR to the task branch, passing checks, committing, pushing a branch or opening a PR never authorizes updating local or remote `main`.

### Finish a task

After the task checks pass, report the branch, worktree path, changes and verification results. Keep the branch and worktree available. Stop here unless the user has requested further action.

- **Branch push.** When the user asks to push the task commits without naming a destination, push only the task branch to its matching remote branch after `npm run check:pr` passes. If the intended branch is unclear, confirm the destination before pushing.
- **Pull request.** Open a PR only when explicitly requested. Leave it open until the user explicitly requests a merge.
- **Integration into main.** Require an explicit request naming `main` before merging, fast-forwarding or otherwise advancing it. A local merge and a push to `origin/main` require separate authorization. The user may request both in one message.

For an authorized local integration, use the original `autark` checkout and preserve unrelated edits.

1. Check the current branch, working tree and incoming commits. Merge only the approved work into local `main` with `git merge feat/<topic>`.
2. Run `npm run check:main` to verify the integrated revision. Resolve any failures. Stop here unless the user also authorized a push to `origin/main`.
3. Confirm the outgoing commits match the authorized scope and push the verified revision with `git push origin main`.
4. Wait for the [GitHub CI workflow](.github/workflows/ci.yml) to pass for the exact commit pushed to `main`. Keep the branch and worktree until CI succeeds.
5. Check `git -C ../autark-branch-<topic> status --short` and preserve any uncommitted or untracked work. Once the worktree is clean, run `git worktree remove ../autark-branch-<topic>`.
6. Delete the merged local branch with `git branch -d feat/<topic>`.
