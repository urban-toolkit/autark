<div align="center">
  <img src="https://raw.githubusercontent.com/urban-toolkit/autark/main/.doc/images/logo.svg" alt="Autark Logo" height="120" />

  <h1>@urban-toolkit/autk-ui</h1>

  <p><strong>View state, shareable URLs, linked views, async guards, and opt-in DOM controls for Autark apps.</strong></p>

  <p>
    <a href="https://autarkjs.org/">Website</a> ·
    <a href="https://autarkjs.org/introduction.html">Docs</a> ·
    <a href="https://autarkjs.org/gallery/">Examples</a> ·
    <a href="https://autarkjs.org/demo-apps/">Demo Apps</a> ·
    <a href="https://arxiv.org/abs/2604.20759">Paper</a>
  </p>
</div>
<br>

**`@urban-toolkit/autk-ui`** provides small, zero-dependency TypeScript utilities for typed view state (`choices`), URL/history synchronization (`bindUrl`), cross-view selection and hover linking (`linked`), async race guards (`Latest`, `Opening`), and optional DOM controls (`@urban-toolkit/autk-ui/dom`).

## Installation

```bash
npm install @urban-toolkit/autk-ui
```

ESM, CommonJS, and browser-script builds are supported. The root entry (`@urban-toolkit/autk-ui`) has no DOM dependencies and type-checks in Node without DOM typings; DOM controls live under `@urban-toolkit/autk-ui/dom`.

## Usage

Declare view settings once, sync them with the URL, bind button controls, link views, and guard slow async work:

```ts
import {
  bindUrl,
  choice,
  choices,
  flag,
  integer,
  Latest,
  linked,
  list,
  numbers,
} from '@urban-toolkit/autk-ui';
import { segmented, toggles } from '@urban-toolkit/autk-ui/dom';

// 1. Typed view state synced with the URL hash
const settings = choices({
  mode: choice(['2d', '3d'], '3d'),
  split: flag(),
  frame: integer({ min: 0, fallback: null }),
  layer: list(choice(['depth', 'risk'], 'depth'), ['depth']),
  point: numbers(2, { valid: ([lon, lat]) => Math.abs(lon) <= 180 && Math.abs(lat) <= 90, digits: 5 }),
});

const unbind = bindUrl(settings, { part: 'hash' });
settings.onChange((next) => draw(next));
settings.update({ point: [-74.008, 40.717], split: true }, { history: 'push' });

// 2. Opt-in DOM controls bound to the same state
const modeButtons = segmented(settings, 'mode', { label: 'Map mode', text: (m) => m.toUpperCase() });
const layerButtons = toggles(settings, 'layer', { label: 'Layers', text: (l) => l, minimum: 1 });

// 3. Cross-view selection without echo loops
const selection = linked<number[]>({ initial: [] });
const detachPlot = selection.connect('plot', (ids) => plot.setSelection(ids));

// 4. Cancel obsolete async reads
const query = new Latest();
async function inspect(point: readonly number[]) {
  const current = query.start();
  const values = await readRaster(point, { signal: current.signal });
  if (current()) showSample(values);
}
```

### Layouts & Panels (`@urban-toolkit/autk-ui/dom`)

Import `@urban-toolkit/autk-ui/tokens.css` (design tokens only) or `@urban-toolkit/autk-ui/styles.css` (tokens + component styles), then compose layouts and panels:

- **Layouts (expose named slots):** `floatingLayout` (full-bleed `stage` + `topLeft`, `topCenter`, `topRight`, `bottomLeft`, `bottomCenter`, `bottomRight`) and `gridLayout` (declarative CSS Grid with named `areas` and `slots`).
- **Panels (work in any slot or standalone):** `panel` (`flush` / `floating`), `bar` (brand pill, toolbar, or dock with separators), `drawer`, `modal`, `popover`.
- **Feedback:** `loadingOverlay`, `progressBanner`, `guideBar`, `errorToast`.
- **Controls & summaries:** `segmented`, `toggles`, `tabs`, `rangeSlider`, `kpiGrid`.

### Camera and polygon links

```ts
import { cameraParam, choices, ringParam, ringsParam, polygonsParam } from '@urban-toolkit/autk-ui'

const view = choices({
  cam: cameraParam(),
  area: ringParam({ digits: 5, geographic: true }),
  regions: ringsParam({ digits: 4 }),
  polygons: polygonsParam({ digits: 5, requireClosed: true }),
})
```

`cameraParam()` reads a `v1:` camera snapshot or comma-separated target and eye coordinates with an optional up vector. Six values expand to nine using the up vector `[0, 1, 0]`. Use a compatible workspace origin. Call `normalizeCameraPose` to validate a pose received outside the URL model.

A ring stores comma-separated coordinate pairs. The optional `separator: '/'` uses slash-separated pairs with compact decimals. Rings keep their existing closure unless `requireClosed` rejects open input. Semicolons separate independent rings in `ringsParam`. In `polygonsParam`, semicolons separate an exterior from its holes and pipes separate polygons.

Invalid camera and ring fields read as `null`. Invalid collections read as an empty array. Formatting rejects rings with zero area before or after rounding. An analytical app should reject a supplied invalid region before running a query and check topology against its own query engine.

### URL Compatibility Contract

- **History (`push` vs. `replace`)**: `bindUrl` defaults to `replace` so continuous updates (camera moves, sliders) do not flood browser history. Pass `{ history: 'push' }` on discrete actions so Back and Forward step through meaningful changes. Multiple updates in the same event-loop turn batch into one URL write (promoting to `push` if any update requested `push`).
- **Restore & normalization**: On bind and on `popstate` / `hashchange`, `bindUrl` restores all declared fields atomically with `{ source: 'url' }`. Missing or malformed parameters fall back to each codec's default without throwing, and the URL is normalized in place via `replaceState`.
- **Fragment (`hash`) coexistence**: Foreign parameters and the other URL part (`search` vs. `hash`) are preserved. Avoid `part: 'hash'` when an app relies on client-side hash routing or in-page anchor links that overwrite `location.hash` (use `part: 'search'` instead).

## Documentation

- [User Guide (`autk-ui`)](https://autarkjs.org/autk-ui/)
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
