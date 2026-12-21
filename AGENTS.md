# AGENTS.md

## Language
- Write all authored material in US English (en-US), regardless of the conversation language. This includes documentation, code comments, commit messages, PR titles/descriptions/comments, release notes, and other written artifacts.
- Never post PR messages in Brazilian Portuguese (pt-BR).

## Project Overview
**Autark** is a modular and serverless toolkit for urban visual analytics, built in TypeScript with WebGPU acceleration.

## Package Structure
- `@urban-toolkit/autk-core`: Shared core package used by the other Autark modules. It is developed in this monorepo as a normal workspace package and published to npm.
- `@urban-toolkit/autk-db`: Spatial database for urban datasets.
- `@urban-toolkit/autk-compute`: WebGPU-based computation engine.
- `@urban-toolkit/autk-map`: 2D/3D map visualization library.
- `@urban-toolkit/autk-plot`: D3.js based plot library.
- `@urban-toolkit/autk-ui`: View state, shareable URLs, linked views, async guards, and opt-in DOM controls.
- `@urban-toolkit/autk`: Aggregated convenience package that re-exports the published modules.

## Module interoperability
- Keep Core independent of all other Autark packages. DB, Map, Plot, Compute and UI may depend on Core only among Autark packages. The umbrella package re-exports modules. Applications compose them.
- Define shared data formats, identity, selection and change protocols in Core. Use compatible FeatureCollections and top-level session `autkId` values for feature interactions. Resolve durable domain keys explicitly when loading or restoring data.
- Keep execution inside the responsible module. UI provides optional, generic state and interaction helpers. Preserve independent use of every module without a required database, UI, global registry or automatic cross-module subscriptions.
- Applications own authoritative data, propagation, synchronization, persistence, ordering, invalidation and analytical scope. Expose explicit operations and results so applications can apply those policies.
- See [Module interoperability](.doc/archive/analytical-workflows/MODULE-INTEROPERABILITY.md) for protocol boundaries and [data flow](.doc/archive/analytical-workflows/DATA-FLOW-AND-SYNCHRONIZATION.md) for examples. Proposed APIs require implementation and verification before use.

## Compute API design
- Make GPU computation and analytics accessible in a WebGPU-enabled browser. Express public operations in terms of data, mathematical operations and results. Keep device setup, buffer allocation, bindings, dispatch configuration and numerical precision strategies internal.
- Implement built-in algorithms with the same public primitives available to external authors. Let authors compose operations in TypeScript and add WGSL for custom logic without setting up WebGPU. Keep low-level controls optional.
- Keep intermediate results on the GPU when practical. Demonstrate new primitives with a minimal example that needs no manual WebGPU setup.

## Key Package Conventions
- Import shared core APIs from `@urban-toolkit/autk-core`, not from local symlinks or copied sources.
- Treat `@urban-toolkit/autk-core` as a first-class workspace dependency during development and as a published dependency for npm consumers.
- When changing shared core APIs, check the dependent packages (`autk-map`, `autk-db`, `autk-compute`, `autk-plot`) for type, build, and packaging impact.
- Prefer built-in `autk-map` controls for map interactions when they support the required behavior.
- Use `autk-ui` for workspace composition and application-specific controls.
- Document any custom map control and the interaction it supports.

## Development Commands

### Setup & Build
- `make install`: Install all dependencies.
- `make build`: Build all core libraries, including `@urban-toolkit/autk-core` first.
- `make build-all`: Build all core libraries (same as `make build`).
- `make map`: Build `autk-map`.
- `make db`: Build `autint-db`.
- `make plot`: Build `autk-plot`.
- `make compute`: Build `autk-compute`.
- `make clean`: Remove `node_modules` and build artifacts.

### Running Development Server
- `make dev`: Start dev server for the `gallery` app and watch all workspace packages, including `@urban-toolkit/autk-core`.
- `make dev APP=<app_name> OPEN=<path>`: Start dev server for a specific app and file (e.g., `make dev APP=usecases OPEN=/src/urbane/main.html`).

### Verification & Documentation
- `make lint`: Run linting.
- `make typecheck`: Run type checking across all modules.
- `make verify`: Run the CI verification suite (lint, typecheck, build).
- `make package-validate`: Build packages and validate the publishable npm artifacts.
- `make docs`: Generate TypeDoc documentation.

## Key Conventions
- **Tech Stack**: TypeScript, WebGPU, D3.js.
- **Environment**: Requires WebGPU enabled in the browser (Chrome/Edge default; Firefox Nightly requires configuration).
- **Data Formats**: OpenStreetMap, GeoJSON, GeoTIFF.

## Releases
- Every coordinated npm publication must also have a GitHub Release using the umbrella package tag, with migration notes and marked Latest.
- Create it only after all seven npm packages and their matching Git tags are verified. See `.doc/NPM-RELEASE.md`.

## GIT
- Commit each completed, verified PR integration or release fix without asking again. For other work, commit only when explicitly requested.
- Never push unless explicitly requested.
- Always commit the code using git best practices (https://www.conventionalcommits.org/en/v1.0.0/)
