# Proposal: `@urban-toolkit/autk-ui` — Architecture, Scope, and Event Alignment

> [!NOTE]
> This proposal builds on Claudio Silva's [`autark-ui`](https://github.com/ctsilva/autark-ui) prototype, Autark's [USECASE-DESIGN-GUIDELINES.md](./USECASE-DESIGN-GUIDELINES.md), and recurring UI patterns observed across `usecases/` (`shadows`, `urbane`, `urban-pulse`, `niteroi`, and `shared/`).

## 1. Goals & Guiding Principles

1. **Eliminate repeated app plumbing** — view state, shareable URLs/history, cross-view selection/hover, safe async work, shared loading/progress feedback, and reusable container-scoped layouts.
2. **Stay modular and unopinionated (opt-in layers)** — apps must never be locked into a rigid dashboard template. A Node, React, or custom app can import only the DOM-free logic root; vanilla TypeScript apps can opt into `/dom` controls, CSS tokens, and slot-based shells.
3. **Zero runtime dependencies** — pure TypeScript, standard DOM APIs, and CSS custom properties (`--autk-*`).
4. **Clean public API from day one** — drop prototype-only aliases (`bindQuery`, `linkedSelection`) and replace `onBrushEnd` with native brush completion in `autk-plot` before the first release (`5.1.0`).
5. **Pilot-driven visual & layout APIs** — start the visual layer with tokens and shared loading/error patterns, and let two real pilots (**Shadow Profiler** and **Urban Pulse**) establish the sizing, accessibility, and teardown contracts before stabilizing the full control/shell surface.
6. **First-class monorepo package** — lives at `autk-ui/`, follows Autark's build/test/lint/release pipeline (updated for 7 coordinated packages), and is re-exported by `@urban-toolkit/autk` (`@urban-toolkit/autk/ui`).

---

## 2. Three-Layer Opt-In Architecture & Explicit Import Boundary

Installation does not change — everything ships inside a single npm package (`@urban-toolkit/autk-ui`, also included in `@urban-toolkit/autk`). Subpath exports make the DOM boundary explicit:

```mermaid
flowchart TB
    L1["Layer 1: Core Logic — @urban-toolkit/autk-ui<br/>choices · codecs · bindUrl · linked · Latest · Opening<br/>(Node-safe imports & types; zero CSS)"]
    L2["Layer 2: Design System CSS (opt-in)<br/>@urban-toolkit/autk-ui/tokens.css · /styles.css<br/>(Architectural Light tokens & shared feedback styles)"]
    L3["Layer 3: Slot-Based Controls & Shells — @urban-toolkit/autk-ui/dom<br/>v5.1.0: segmented · toggles<br/>Pilot-proven: feedback, tabs, drawer, container-scoped shells"]

    L1 --> L3
    L2 -. "optional styling" .-> L3
```

| Layer | Import path | Requires DOM typings? | Requires CSS? | Typical consumer |
| --- | --- | --- | --- | --- |
| **Layer 1 — Core Logic** | `@urban-toolkit/autk-ui` | No (`bindUrl` requires a browser `Window` only at call time) | No | Any app (Node tests, React, Vue, Svelte, vanilla TS) |
| **Layer 2 — Design Tokens & Base CSS** | `@urban-toolkit/autk-ui/tokens.css`<br/>`@urban-toolkit/autk-ui/styles.css` | No | Yes (opt-in) | Apps adopting Autark's *Architectural Light* look |
| **Layer 3 — Controls & Layout Shells** | `@urban-toolkit/autk-ui/dom` | Yes | Optional (works unstyled, looks polished with Layer 2) | Vanilla TS use cases & rapid prototypes |

> [!IMPORTANT]
> **Verification rule for the root entry:** CI must verify that `@urban-toolkit/autk-ui` imports and type-checks cleanly in a Node consumer without browser globals or `lib: ["DOM"]`.

---

## 3. Layer 1 — Core Logic (From Claudio's Prototype, Hardened)

### Public API

| Primitive | Purpose | Notes |
| --- | --- | --- |
| `choices(fields, opts?)` | Typed, frozen state snapshot with `set`, `update`, `restore`, `read`, `params`, `same`, `onChange` | Round-trips through codecs so in-memory state and URL always agree. |
| Codecs: `choice`, `flag`, `integer`, `numbers`, `list`, `optional`, `omitDefault`, `custom` | Declarative URL parse/format + validation/rounding | Single source of truth for encoding and decoding. |
| `bindUrl(settings, opts?)` | Two-way URL (`search` or `hash`) + `pushState`/`replaceState` history sync | Batches per microtask; preserves foreign parameters; tags restores with `source: 'url'`. **Drop `bindQuery`.** |
| `linked({ initial, equals? })` | Named pub/sub channel for selection or hover across views | Suppresses synchronous echo loops; replays current value to newly opened views. **Drop `linkedSelection`.** |
| `Latest` | Cancels/invalidates obsolete async work (`current()` + `current.signal`) | Ideal for DuckDB queries, raster reads, and GPU passes. |
| `Opening<T>` | Safe async initialization with deduplication and disposal if closed mid-open | Must enforce its documented one-at-a-time guarantee across rapid `close()` + `open()` cycles (fix and test in PR 1). |

> [!IMPORTANT]
> - **`onBrushEnd` is intentionally excluded from `autk-ui`.** Native brush completion ships in `autk-plot` alongside `autk-ui` before the `5.1.0` release (see Section 6).
> - **URL compatibility contract:** Because a shared URL becomes a compatibility contract as soon as someone bookmarks or cites it, `autk-ui` documentation must explicitly specify: (1) which actions `push` vs. `replace` history, (2) how existing/malformed links are restored and normalized, and (3) how `part: 'hash'` coexists with apps that also use the URL fragment for routing or anchors.
> - **Rapid `close()` / `open()` in `Opening`:** In the prototype, `close()` clears `this.pending = null` before the in-flight `start()` settles, allowing a second initialization to overlap the first. PR 1 must ensure a new `start()` waits for or serializes cleanly against a settling canceled start (with a regression test).

### Simple Example — State, URL, Linked Views & Async Guard

```ts
import { bindUrl, choice, choices, flag, Latest, linked, list, numbers } from '@urban-toolkit/autk-ui';

// 1. Declare the app's view once
const view = choices({
  mode: choice(['city', 'local', 'impact'], 'city'),
  layers: list(choice(['buildings', 'roads', 'shadows'], 'buildings'), ['buildings', 'shadows']),
  split: flag(),
  cam: numbers(5, { digits: [5, 5, 2, 1, 1] }),
});

// 2. Keep the URL in sync (reload-safe, Back/Forward works)
const unbindUrl = bindUrl(view, { part: 'hash' });

// 3. Guard slow async work against newer clicks
const queryGuard = new Latest();

view.onChange(async (next, prev) => {
  if (next.mode !== prev.mode) {
    const current = queryGuard.start();
    const result = await runSlowAnalysis(next.mode, { signal: current.signal });
    if (!current()) return; // A newer change arrived while we awaited
    renderAnalysis(result);
  }
});

// 4. Share selection across map and plots without echo loops
const selection = linked<number[]>({ initial: [] });
const offMap = selection.connect('map', (ids) => map.setSelection('buildings', ids));
const offPlot = selection.connect('plot', (ids) => plot.setSelection(ids));

// Clicking a building notifies the plot, but never echoes back to the map
selection.publish([42, 43], 'map');
```

---

## 4. Layer 2 — Opt-In Design System CSS (*Architectural Light*)

Today, [USECASE-DESIGN-GUIDELINES.md](./USECASE-DESIGN-GUIDELINES.md) documents ~40 `--autk-*` CSS variables and rules that each use case manually copies into its own `main.css`. Moving this into Layer 2 turns the style manual into real, versioned stylesheets:

- **`@urban-toolkit/autk-ui/tokens.css`** — only the `:root` `--autk-*` custom properties (typography, slate ink hierarchy, frosted glass vs. solid white surfaces, cobalt accent, semantic red/blue gain/loss, radii, shadows, easing).
- **`@urban-toolkit/autk-ui/styles.css`** — imports `tokens.css` plus opt-in, **container-scoped** classes for:
  - Initial loading screen (replacing `usecases/src/shared/loading.css`), top-anchored spinner, and error state.
  - Buttons (`.autk-btn`, `.autk-btn-primary`, `.autk-btn-danger`, using `:where(...)` so variant contrast never breaks).
  - Surfaces, cards, drawers (`data-open="true" | "false"`), KPI tiles (`tabular-nums`), contextual dark guide bar, and progress banners.

> [!NOTE]
> **Container-scoped sizing & multi-map safety:** Shells and overlays must size to their host container by default (`width: 100%; height: 100%`), with full-viewport (`100vw × 100dvh`) as an explicit opt-in option. Never hardcode global `#autkMapUi` or `#autkMapLegend` selectors — `AutkMap` suffixes its control IDs per instance ([map-ui.ts](../autk-map/src/map-ui.ts#L1130)), so fixed ID selectors break whenever two maps coexist (e.g., Urban Pulse or split-view). Use explicit layout slots or per-instance clearance inputs instead.

### Simple Example — Importing and Customizing Tokens

```css
@import '@urban-toolkit/autk-ui/styles.css';

/* Optional per-app customization without fighting specificity */
:root {
  --autk-accent: #0f766e;
  --autk-accent-hover: #115e59;
}
```

---

## 5. Layer 3 — Slot-Based Controls, Feedback & Layout Shells (`@urban-toolkit/autk-ui/dom`)

Layer 3 starts small in **PR 1** (`segmented`, `toggles` from Claudio's prototype) and expands in **PR 3** based on two real pilots:
- **Pilot 1 — Shadow Profiler**: establishes map-first progress, cancellation, contextual guide bar, and inspector drawer sizing/clearance.
- **Pilot 2 — Urban Pulse**: establishes linked views, multi-map container scoping, panel card slots, and keyboard/focus behavior for tabs.

Every Layer 3 primitive follows three rules so apps stay flexible:
1. **Slot-based & container-scoped**: returns `{ element, body/slots, ..., dispose() }`. The app owns all inner content (HTML, `AutkPlot`, forms) and mounts the shell inside any host container.
2. **State-driven where appropriate**: controls bind directly to `choices()` fields and update attributes in place (preserving keyboard focus and accessibility).
3. **Explicit async ownership**: feedback primitives like `progressBanner` do **not** guess completion from `Latest` (which has no completion event); the caller owns showing/hiding on cancel, completion, and error.

### Candidate Primitives (Promoted as Pilots Prove Them)

- **Shipped in PR 1 (`/dom`)**:
  - `segmented(settings, key, opts)` — single-choice button group (`aria-pressed`), with optional numbered step badges.
  - `toggles(settings, key, opts)` — multi-choice button group with `minimum` enforcement.
- **Promoted in PR 3 after Shadow Profiler & Urban Pulse pilots**:
  - **Shared feedback** (migrating `usecases/src/shared/ui.ts` and `loading.css`): `loadingOverlay()`, `progressBanner()`, `guideBar()`, `errorToast()`.
  - **Additional controls**: `tabs()` (validated keyboard/focus `role="tablist"`), `rangeSlider()` (`tabular-nums` readout).
  - **Container-scoped shells & panels**: `drawer()` (with explicit `legendClearance` / slot positioning, no global ID selectors), `floatingChrome()` (host-sized by default, `fullViewport?: boolean`), `splitWorkspace()`, `panelCard()`, `kpiGrid()`.

---

### Illustrative Example A — *Map-first* Pilot (Shadow Profiler Style, Safe Cancel Handling)

```ts
import '@urban-toolkit/autk-ui/styles.css';
import { bindUrl, choice, choices, Latest } from '@urban-toolkit/autk-ui';
import {
  drawer, floatingChrome, guideBar, kpiGrid,
  loadingOverlay, progressBanner, segmented,
} from '@urban-toolkit/autk-ui/dom';

// 1. View state synced with URL
const view = choices({
  mode: choice(['city', 'local', 'impact'], 'city'),
});
bindUrl(view, { part: 'hash' });

// 2. Build the map-first shell inside its host container (fullViewport opt-in)
const loading = loadingOverlay({ title: 'Preparing Manhattan' });
const guide = guideBar({ defaultText: 'Select a mode above, then click Run.' });
const modeButtons = segmented(view, 'mode', {
  label: 'Analysis mode',
  numbered: true,
  text: (m) => ({ city: 'City', local: 'Local', impact: 'Impact' }[m]),
  history: 'push',
});

const shell = floatingChrome({
  fullViewport: true,
  brand: { title: 'Shadow Profiler', logoSrc: '/autark-logo.svg' },
  toolbar: modeButtons.element,
  guide: guide.element,
});
document.body.append(shell.element);

// 3. Slide-in inspector drawer with explicit clearance (safe with multiple AutkMap instances)
const inspector = drawer({
  side: 'right',
  title: 'Analysis',
  open: false,
  bottomClearancePx: 170,
});
shell.element.append(inspector.element);

const kpis = kpiGrid();
inspector.body.append(kpis.element);

// 4. Caller explicitly owns banner visibility on cancel, completion, and error
const compute = new Latest();
const banner = progressBanner({
  onCancel: () => {
    compute.cancel();
    banner.hide();
  },
});
shell.element.append(banner.element);

async function runQuery() {
  const current = compute.start();
  banner.show('Computing shadows…');
  try {
    const metrics = await computeShadows(view.value.mode, { signal: current.signal });
    if (!current()) return;
    kpis.render([
      { label: 'Mean shadow', value: `${metrics.meanMin.toFixed(1)} min` },
      { label: 'Net change', value: `+${metrics.deltaHa.toFixed(2)} ha`, tone: 'loss' },
    ]);
    inspector.setOpen(true);
  } finally {
    if (current()) banner.hide();
  }
}

loading.hide();
```

### Illustrative Example B — *Split Workspace* Pilot (Urban Pulse / Linked Views Style)

```ts
import '@urban-toolkit/autk-ui/styles.css';
import { bindUrl, choice, choices, linked } from '@urban-toolkit/autk-ui';
import { panelCard, splitWorkspace, tabs } from '@urban-toolkit/autk-ui/dom';
import { PlotEvent } from '@urban-toolkit/autk-plot';

const view = choices({
  panel: choice(['rank', 'similarity'], 'rank'),
});
bindUrl(view);

// 1. Container-scoped multi-pane workspace
const workspace = splitWorkspace();
const monitorCard = panelCard({ title: 'Pulse Monitor' });

const monitorTabs = tabs(view, 'panel', {
  label: 'Monitor views',
  text: (k) => (k === 'rank' ? 'Rank Overview' : 'Similarity Search'),
});
monitorCard.body.append(monitorTabs.element);
workspace.monitorColumn.append(monitorCard.element);
document.querySelector('#app')!.append(workspace.element);

// App mounts its own AutkPlot inside the tab slot
const rankPlot = createRankPlot(monitorTabs.panels.rank);

// 2. Link map and plot using native brush completion (no onBrushEnd workaround)
const selection = linked<number[]>({ initial: [] });
selection.connect('map', (ids) => map.setSelection('pulses', ids));
selection.connect('rank', (ids) => rankPlot.setSelection(ids));

rankPlot.events.on(PlotEvent.BRUSH, (e) => {
  if (e.phase === 'end') selection.publish(e.selection, 'rank');
});
```

---

## 6. Native Event Alignment in `autk-plot` and `autk-map`

### A. `autk-plot` — Ships Before `5.1.0` (PR 2, 100% Non-Breaking)

Target files: [types-events.ts](../autk-plot/src/types-events.ts), [plot-base-interactive.ts](../autk-plot/src/plot-base-interactive.ts#L900).

| Proposed addition | Payload & behavior requirements | Why it matters |
| --- | --- | --- |
| **`phase?: 'start' \| 'brush' \| 'end'`** on existing `BRUSH`, `BRUSH_X`, `BRUSH_Y` payloads | Carry `phase` through **both** the D3 `'start' \| 'brush' \| 'end'` handlers ([line 900](../autk-plot/src/plot-base-interactive.ts#L900)) and the separate clear helper (`commitBrushSelection`, [line 1349](../autk-plot/src/plot-base-interactive.ts#L1349), emitting `extent: null`). Preserve existing event cadence. | Zero breaking changes for existing listeners; avoids doubling the `PlotEvent` enum; gives a direct migration path when `onBrushEnd` is dropped. |
| **`source?: 'pointer' \| 'api'`** on `PlotEventData` | Derived from `Boolean(event.sourceEvent)`. Must preserve `setSelection()`'s current suppression of brush emissions when clearing brush visuals. | Matches `MapEventData.source` and prevents echo loops. |
| **Regression tests** | Verify that an `e.phase === 'end'` listener fires **once per gesture**, including brush clear and pointer release outside the chart, and that programmatic `setSelection()` preserves existing suppression behavior. | Guarantees reliable DuckDB/GPU query triggering. |

### B. `autk-map` — Follow-Up PRs (Each Scoped to Its Own Contract)

Each map event evolves independently after `5.1.0` once its exact contract is finalized:

| Event | Scoped contract to define before implementation | Reference |
| --- | --- | --- |
| **`MapEvent.CAMERA_END`** | Build on the existing camera change listener ([region-drawer.ts](../autk-map/src/region-drawer.ts#L120)); explicitly define what ends a drag or wheel gesture and which programmatic camera updates should be persisted to URLs. | Camera sync & shareable links |
| **`MapEvent.LAYER_VISIBILITY`** (starting narrow) | Emit layer visibility changes through `updateRenderInfo`. Do **not** collapse into an ambiguous `active: boolean`, since [map-ui.ts](../autk-map/src/map-ui.ts#L1018) separates visibility, legend ownership, hover, and picking. | Keeping URL layer toggles in sync with built-in map menu |
| **Single-click coordinate inspection** | Build on `screenToLonLat()` ([map.ts](../autk-map/src/map.ts#L309)), specifying behavior for `null` (outside map), drag cancellation, and double-click. Keep separate from feature picking (`MapEvent.CLICK`). | Raster `identify(lon, lat)` & route picking without raw canvas listeners |

---

## 7. Monorepo Integration & Coordinated `5.1.0` Release Plan

### Workspace, Umbrella & 7-Package Release Alignment
- Add `autk-ui` to root `package.json` `workspaces`, `Makefile`, `tsconfig`, ESLint, TypeDoc, `.github/scripts/validate-packages.mjs`, `pack-packages.mjs`, `test-packages.mjs`, and `prepare-release.mjs`.
- Build with Vite + `build-package.mjs` (ESM, CJS, UMD, `.d.ts`, plus `/dom` subpath and CSS exports in Layer 2).
- Port prototype tests from `node --test` to **Vitest** and add a Node-only import/typecheck verification for the root entry.
- Re-export from `@urban-toolkit/autk` using the **exact same pattern** as `core`, `map`, `db`, `compute`, and `plot`:
  - `autk/src/index.ts`: `export * as ui from '@urban-toolkit/autk-ui';`
  - `autk/src/ui.ts`: `export * from '@urban-toolkit/autk-ui';`
  - `autk/vite.config.ts`: add the `ui` entry alongside the existing entries.
  - `autk/package.json`: add `"./ui"` to `exports` (ESM + CJS + `.d.ts`/`.d.cts`) and `@urban-toolkit/autk-ui` to `dependencies`.
- **Update coordinated release infrastructure from 6 packages to 7 packages** before publication:
  - `.github/scripts/release.mjs`
  - npm Trusted Publisher configuration for `@urban-toolkit/autk-ui`
  - `.doc/NPM-RELEASE.md` and `AGENTS.md`

### Phased Rollout Targeting Coordinated Release `5.1.0`

1. **PR 1 — Package & prototype utilities (`autk-ui`)**:
   - Port Layer 1 (`choices`, codecs, `bindUrl`, `linked`, `Latest`, `Opening`) at root `@urban-toolkit/autk-ui` and `segmented`/`toggles` at `@urban-toolkit/autk-ui/dom`.
   - Drop `bindQuery`, `linkedSelection`, and `onBrushEnd`.
   - Document the URL compatibility contract and fix/test `Opening` for rapid `close()` + `open()`.
   - Verify root Node import/typecheck (no DOM globals), Vitest suite, packed artifacts, umbrella `@urban-toolkit/autk/ui` integration, and 7-package release scripts/runbook.
2. **PR 2 — Native brush completion in `autk-plot` + linked-view pilot**:
   - Add `phase` (both drag and clear paths) and `source` to `autk-plot` brush/interaction events, preserving `setSelection()` suppression.
   - Prove with a linked-view pilot that a brush release triggers one committed update, clearing propagates, and programmatic updates preserve existing behavior.
   - **Minimum bar for cutting `5.1.0`:** Both **PR 1 and PR 2** land in `main` before publishing `5.1.0`.
3. **PR 3 — Tokens, shared feedback & pilot-proven layouts** *(can join `5.1.0` or follow in `5.2.0`)*:
   - Extract `tokens.css` / `styles.css` and shared loading/error helpers (`usecases/src/shared/`).
   - Pilot **Shadow Profiler** (map-first progress/chrome) and **Urban Pulse** (linked views, multi-map container scoping, panel slots) to validate sizing, keyboard/focus, and teardown before promoting `tabs`, `drawer`, and shells to `/dom`.
4. **Follow-up PRs — Scoped `autk-map` events**:
   - Land `CAMERA_END`, layer visibility (`updateRenderInfo`), and single-click `screenToLonLat()` inspection independently as each contract is finalized.
5. **Gradual adoption**:
   - Use in new Autark use cases immediately; migrate existing `usecases/` only when they are next updated. (External apps are out of scope for this plan.)

---

## 8. Release `5.1.0` Acceptance Criteria

Before publishing the first coordinated release (`5.1.0`) containing `@urban-toolkit/autk-ui`, verify three user-visible behaviors end to end:

1. **Shareable view:** Opening a shared link restores the exact same view (and Back/Forward steps through pushed changes cleanly).
2. **Single committed brush:** Completing or clearing a brush triggers exactly one committed update, including when the pointer is released outside the chart.
3. **Safe cancellation:** Canceled async work can neither overwrite the current view nor leave progress feedback stuck on screen.
