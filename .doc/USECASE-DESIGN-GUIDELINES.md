# Autark Use Case UI Design Guidelines

**Visual Identity & Interface Style Manual for Autark Applications**  
Established from **Shadow Profiler** (`usecases/src/shadows/`) and validated on **Urbane** (`usecases/src/urbane/`) to give **Urban Pulse** and future Autark urban visual analytics applications a cohesive, modern look and feel.

> [!NOTE]
> **Scope of this guide:** This document defines the shared **visual identity, floating chrome grammar, typography, colors, surfaces, component styling, motion, and chart polish** across Autark applications. It does **not** dictate which analytical panels an application must contain—each application keeps the views and tools that fit its own domain while presenting them through one unified interface language.

---

## 1. Visual Identity: Architectural Light

Autark applications are spatial analysis instruments built around interactive 2D/3D WebGPU maps and linked visualizations. The interface should stay quiet, structured, and legible so urban geometry and analytical data remain the focal point.

### Core Visual Principles
1. **Map-first floating chrome:** Simply recoloring a rigid split-pane dashboard does not create visual cohesion. For map-centered applications, render a full-bleed `100vw × 100dvh` map canvas with floating chrome (top-left hamburger + aligned Brand Header, top-center mode/panel switcher, dark contextual guide bar, and slide-in/out auxiliary panels).
2. **Surface opacity by content density:** Use frosted translucent glass (`rgba(255, 255, 255, 0.88)` with `backdrop-filter: blur(20px) saturate(165%)`) for lightweight floating toolbars and small map controls. Use **solid white (`#ffffff`)** for data-dense panels containing plots or tables so underlying map colors never bleed through polylines or clash with opaque sticky table columns.
3. **Subtle architectural corners (not bubbly pills):** Use crisp, slightly squared radii (`5px–10px`). Avoid `999px` full-pill shapes on toolbars, cards, and primary buttons.
4. **No nested boxes:** Never stack bordered inputs inside bordered sub-boxes inside a bordered outer bar. Separate distinct control groups with clean whitespace or subtle `1px` hairline dividers, and keep inline inputs/selects borderless on a transparent background (showing a soft hover tint only on interaction).
5. **Color restraint:** Use a monochrome slate hierarchy for chrome and typography, paired with **one primary cobalt accent** (`#1d4ed8`) for active states and primary actions. Reserve semantic red (`#dc2626`) and blue (`#0284c7`) strictly for signed comparisons (loss/gain, diverging scores)—never for decorative variety.
6. **Readable, scannable typography:** Keep UI text comfortable to read (`≥ 13px` for captions/metadata, `14px` for controls and body copy). Use `tabular-nums` on every numeric value so readouts and tables align cleanly without jitter.
7. **Plain language:** Prefer clear, human-readable labels over internal jargon or terse abbreviations (e.g., write *"days"* and *"hours"* instead of `· 1d` or `4h`, and avoid cryptic acronyms where a plain word works).

---

## 2. Design Tokens (`:root` CSS Reference)

Every use case should define (or import) the following semantic `--autk-*` tokens:

```css
:root {
    /* Typography — minimum legible UI text is 13px */
    --autk-font-sans: 'Inter', system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
    --autk-font-mono: ui-monospace, 'SFMono-Regular', Menlo, Monaco, Consolas, monospace;
    --autk-text-xs: 0.8125rem;   /* 13px — captions, muted labels, table metadata */
    --autk-text-sm: 0.875rem;    /* 14px — buttons, inputs, selects, body controls */
    --autk-text-md: 0.95rem;     /* 15px — app title, section headers */
    --autk-text-lg: 1.125rem;    /* 18px — KPI primary metrics */

    /* Surfaces & Frosted Glass */
    --autk-canvas-bg: #eef2f6;
    --autk-glass: rgba(255, 255, 255, 0.88);
    --autk-glass-strong: rgba(255, 255, 255, 0.97);
    --autk-surface: #ffffff;
    --autk-surface-subtle: #f8fafc;
    --autk-surface-hover: #f1f5f9;
    --autk-blur: blur(20px) saturate(165%);

    /* Hairline Borders */
    --autk-border: rgba(15, 23, 42, 0.09);
    --autk-border-strong: rgba(15, 23, 42, 0.16);

    /* Ink Hierarchy */
    --autk-ink: #0f172a;
    --autk-ink-secondary: #475569;
    --autk-ink-muted: #64748b;

    /* Accents & Semantic Diverging Colors */
    --autk-accent: #1d4ed8;
    --autk-accent-hover: #1e40af;
    --autk-accent-soft: rgba(29, 78, 216, 0.10);
    --autk-loss: #dc2626;
    --autk-loss-soft: rgba(220, 38, 38, 0.10);
    --autk-gain: #0284c7;
    --autk-gain-soft: rgba(2, 132, 199, 0.10);

    /* Architectural Corner Radii */
    --autk-radius-sm: 5px;       /* inline list rows, chips, compact badges */
    --autk-radius-control: 6px;  /* inputs, selects, KPI tiles, segmented items */
    --autk-radius-pill: 8px;     /* toolbars, floating bars, primary buttons */
    --autk-radius-card: 10px;    /* cards, panels, drawers, popovers */

    /* Elevation & Motion */
    --autk-shadow-float: 0 1px 2px rgba(15, 23, 42, 0.05), 0 12px 32px -8px rgba(15, 23, 42, 0.14);
    --autk-shadow-sm: 0 1px 2px rgba(15, 23, 42, 0.06);
    --autk-ease: cubic-bezier(0.22, 1, 0.36, 1);
}
```

### Typography & Control Sizing Rules
- **Minimum font size:** `13px` (`0.8125rem`) for captions, notes, and secondary labels; **`14px`** (`0.875rem`) for interactive controls (buttons, selects, inputs, tabs). Avoid sub-12px text.
- **Tabular figures:** Always apply `font-variant-numeric: tabular-nums` to KPI numbers, dates, clocks, slider values, and table columns.
- **Standard target heights:**
  - Compact toolbar / header bars: `40px` (inner buttons `32px`).
  - Form inputs, selects, and secondary buttons: `36px`.
  - Primary action buttons (`Run`, `Compute`, `Apply`): `38px` (`32px` inside compact toolbars).

---

## 3. Branding & `AutkMap` Alignment Reference

### App Brand Mark
- Use the shared two-tone vector logo at `usecases/src/shared/autark-logo.svg`.
- Present it inside a `30 × 30px` circular white badge (`border: 1px solid var(--autk-border-strong)`, `padding: 3px`, `border-radius: 50%`) paired with a bold `--autk-text-md` (`15px`) application title (`Shadow Profiler`, `Urbane`, `Urban Pulse`).
- Keep the brand area minimal and uncluttered—avoid crowding it with status tags or unrelated buttons.

### `AutkMap` Built-in Controls Reference
When an application enables `AutkMap`'s built-in UI (`showUi: true`) and places floating controls over the map, align with these fixed coordinates so nothing overlaps or looks misaligned:

| `AutkMap` built-in element | Fixed coordinates | Alignment tip (when using floating overlays) |
| --- | --- | --- |
| **Layers menu button** (`#autkMapUi`) | `top: 10px; left: 10px; 40 × 40px` | Align an adjacent floating brand bar to `top: 10px; left: 58px; height: 40px` (`8px` gap). |
| **Layers submenu** (`#autkMapSubMenu`) | `left: 10px; width: 260px` (right edge `270px`) | Size an adjacent brand bar to `width: 212px` (`58 + 212 = 270px`) so its right edge aligns flush with the open menu. |
| **Map Legend** (`#autkMapLegend`) | `bottom: 12px; right: 12px; width: 250px` | Reserve vertical clearance above the legend (`~100px` for continuous gradients, **`~250px` for vertical categorical legends**) so right-hand panels never collide with it. |

---

## 4. Component Style Patterns

These visual patterns apply whether an application uses floating overlays, docked panels, or a multi-pane workspace:

### Surfaces & Cards
- **Docked panels / cards:** `background: var(--autk-surface)`, `border: 1px solid var(--autk-border)`, `border-radius: var(--autk-radius-card)`, subtle `--autk-shadow-sm`.
- **Floating overlays over the map:** Use frosted translucent glass (`background: var(--autk-glass)`, `backdrop-filter: var(--autk-blur)`) for compact floating toolbars and small map controls. For **data-dense panels containing plots or tables**, use solid `var(--autk-surface)` (`#ffffff`) or near-opaque `var(--autk-glass-strong)` so map colors never bleed through polylines or create opacity mismatches on sticky table columns.
- **Side panel slide-in/out motion:** Toggle floating auxiliary panels with `data-open="true" | "false"` (rather than `hidden`) and animate them horizontally off the nearest viewport edge using `transition: transform 0.22s var(--autk-ease), opacity 0.18s var(--autk-ease)`. When closed (`data-open="false"`), set `transform: translateX(calc(100% + 24px))` for right-side panels (or `calc(-100% - 24px)` for left-side panels), `opacity: 0`, and `pointer-events: none`, and disable transitions under `prefers-reduced-motion: reduce`.
- **Consistent panel geometry & consolidation:** Keep a primary inspector drawer at the **same width across all modes** (avoid shrinking or jumping width when switching from exploration to impact mode; instead adapt internal KPI/form grids to use the width cleanly). Combine tightly linked views (such as Parallel Coordinates + Table/Indicators) into a single clean panel rather than scattering overlapping boxes across the viewport.
- **Zero panel or legend overlap:** Never allow floating panels to overlap each other or overlap `AutkMap`'s bottom-right legend (`#autkMapLegend`). Always constrain floating drawers with an explicit `max-height` that accounts for the tallest possible legend in that mode (e.g., `calc(100dvh - 170px)` above a continuous legend, `calc(100dvh - 280px)` above legend + range controls, and `calc(100dvh - 320px)` above a multi-class categorical legend) and scroll long lists (`overflow-y: auto`) inside the drawer body.
- **Section titles:** `12px–13px` uppercase (`letter-spacing: 0.05em`, `font-weight: 600`, `color: var(--autk-ink-muted)`) or clean `14px–15px` semibold headings in `--autk-ink`, separated by a `1px solid var(--autk-border)` hairline rather than heavy filled header bars.

### Buttons & Segmented Controls
- **Primary action button (`.primary`):** Solid cobalt fill (`background: var(--autk-accent)` / `#1d4ed8`), white text (`#ffffff`), `font-weight: 600`, `border: 1px solid transparent`, `border-radius: var(--autk-radius-pill)`, hover `--autk-accent-hover` (`#1e40af`) with `#ffffff` text.
- **Secondary / default button:** Crisp white fill (`background: var(--autk-surface)`), dark slate ink (`color: var(--autk-ink)` / `#0f172a`), `font-weight: 500`, `border: 1px solid var(--autk-border-strong)`, `border-radius: var(--autk-radius-control)`, hover `var(--autk-surface-hover)`.
- **Compact / ghost button:** Transparent or white fill with `--autk-ink-secondary` text, hovering to `--autk-surface-hover` and `--autk-ink`.
- **Contrast & CSS specificity rule:** Always pair `background` and `color` together on every button variant, and wrap generic container button selectors in `:where(...)` so variant classes (like `.primary`) always override base styles and white text can never appear on a white/light surface.
- **Segmented tabs / mode switchers:** Place options on a quiet `--autk-surface-subtle` or frosted track with `1px` border and `--autk-radius-pill`; style the active mode item with `--autk-surface`, `--autk-ink` semibold text, and `--autk-shadow-sm` (and auxiliary panel toggles with `--autk-accent` text when open). For multi-scale urban workflows, use compact 1-word labels paired with numbered step badges (e.g., `1 City · 2 Local · 3 Impact`, `20 × 20px`, `--autk-radius-sm`, `--autk-accent` fill with white text when active, `--autk-surface-hover` when inactive) and place a dark contextual guide bar directly beneath the switcher to explain the current step or active map gesture.
- **Disabled states:** Reduce opacity to `0.45` with `cursor: not-allowed`; never hide disabled controls unexpectedly if their presence communicates workflow progression.

### Form Controls & Inline Toolbars
- **Inputs & selects (in forms):** `height: 36px`, `font-size: var(--autk-text-sm)`, `border: 1px solid var(--autk-border-strong)`, `border-radius: var(--autk-radius-control)`, `background: var(--autk-surface)`, cobalt focus ring (`0 0 0 3px var(--autk-accent-soft)`).
- **Inputs & selects (in compact toolbars):** Keep them borderless and transparent inside their toolbar container, separated by `1px` vertical hairlines, revealing `--autk-surface-hover` on hover/focus to avoid the "box inside a box" look.
- **Range sliders:** Thin `4px` neutral track (`rgba(15, 23, 42, 0.12)`), clean circular cobalt thumb (`14px`, `--autk-accent`), paired with a `tabular-nums` value readout.

### Data Readouts, Lists & Badges
- **KPI tiles:** Subtle `--autk-surface-subtle` background, `1px solid var(--autk-border)`, `--autk-radius-control`, `13px` muted label above `18px` bold `tabular-nums` value. Use `--autk-loss` / `--autk-gain` text tints only for signed deltas.
- **Ranked / interactive lists:** Clean borderless rows (`--autk-radius-sm`) with subtle hover fill (`--autk-surface-hover`), clear label on the left, `tabular-nums` value/delta on the right, and optional compact horizontal bar indicator.
- **Chips / tags:** `font-size: var(--autk-text-xs)`, `padding: 3px 8px`, `border-radius: var(--autk-radius-sm)`, subtle `--autk-surface-subtle` fill with `1px` hairline border.

### Contextual Hints & Progress Feedback
- **Persistent guide bar & map gesture hints:** Place a high-contrast dark floating bar (`rgba(15, 23, 42, 0.90)`, white `13px` text, `--autk-radius-pill`, `backdrop-filter: blur(12px)`) directly beneath the top-center mode switcher. Show concise stage-specific guidance by default, and temporarily swap its text to the active gesture instruction whenever a map tool (such as polygon drawing or building picking) is engaged.
- **Initial loading screen & anchored spinner:** Import [`usecases/src/shared/loading.css`](../usecases/src/shared/loading.css) in the page stylesheet, as Urban Pulse, Urbane, and Shadow Profiler do. Use `#loading-overlay` with `role="status"` and `aria-live="polite"`, containing `#loading-box` with `#loading-spinner`, `#loading-title`, `#loading-text`, and `#loading-note`. The overlay is solid `--autk-canvas-bg`; the centered card is near-opaque white, at most `26rem` wide, with a hairline border, `10px` corners, and the shared floating shadow. The spinner is a `34 × 34px` ring with a `3px` neutral track and cobalt leading edge, rotating once every `0.8s`. The card is anchored from its top edge, so wrapping messages do not move the spinner. Reduced motion disables rotation; the error state hides the ring without collapsing its slot.
- **Task-normalized spinner copy:** Keep the card title as `Preparing <Location>` (e.g., `Preparing Manhattan`), always end active status lines with a single Unicode ellipsis (`…`, not `...`), use plain language (avoid raw file extensions like `PBF` or `CSV` in primary headings), and follow consistent present-participle phrasing by task type:
  - **Database init:** `Initializing spatial database…`
  - **Loading data:** `Loading <area or dataset> data…` *(optional detail note listing layers/sources)*
  - **Joining / aggregating:** `Joining <metric or layer>…` / `Aggregating <metric>…`
  - **GPU / analytical compute:** `Computing <analysis>…` *(include `(c/t)` counter when iterating)*
  - **View setup / layer upload:** `Initializing map…`, `Initializing map and charts…`, or `Updating map layers…`
- **In-app progress banners:** Clean frosted-glass floating banner with a cobalt spinner, clear phase-specific message following the task verbs above (e.g., distinguishing compute vs. layer updates), and an inline **Cancel** button for long-running operations.

---

## 5. `AutkPlot` Visual Guidelines

Charts and tables rendered by `@urban-toolkit/autk-plot` should integrate seamlessly with the Architectural Light aesthetic:

1. **External HTML headings:** Suppress `AutkPlot`'s oversized internal SVG title (`labels: { title: ' ' }` or `''`) and render a crisp `13px–14px` semibold HTML heading above the plot host instead. Omit redundant axis titles when tick labels are already self-explanatory.
2. **Tight margins & generous sizing:** Avoid wasted whitespace around SVG plots; use compact margins tailored to the chart's tick labels and give bar/line plots at least `185px` height (and at least `460px` card width when displaying 12+ categories or multi-axis plots like parallel coordinates).
3. **Block host sizing:** Style chart host containers with `display: block; width: 100%` (avoid `display: flex; align-items: center`) so `width: 'auto'` SVGs measure and fill their container reliably across resizes.
4. **Explicit color encoding:** Always pass `attributes.color` whenever `style.colorMap` is configured so marks receive the intended palette rather than falling back to neutral gray.
5. **Cohesive built-in palettes:**
   - Sequential quantities: prefer `ColorMapInterpolator.SEQ_BLUES` with `ColorMapDomainStrategy.MIN_MAX` (or the app's matching sequential interpolator) over flat ad-hoc 2-stop arrays so relative variation reads clearly.
   - Signed / diverging quantities: `ColorMapInterpolator.DIV_RED_BLUE` with a symmetric domain `[-maxAbs, 0, maxAbs]` so zero stays neutral.
6. **Table styling:** Style `AutkPlot` tables with `--autk-font-sans`, `13px` text, `tabular-nums` on numeric cells, subtle `1px solid var(--autk-border)` horizontal dividers, sticky `--autk-surface-subtle` headers, and `--autk-accent-soft` row selection highlights.

---

## 6. Visual Adoption Checklist

When restyling an existing application (such as **Urban Pulse**) or building a new one:
- [ ] Adopt the `--autk-*` CSS design tokens (palette, ink hierarchy, radii, shadows, transitions).
- [ ] Use a full-bleed map canvas with floating chrome, aligned top-left Brand Header (`usecases/src/shared/autark-logo.svg`), top-center numbered mode switcher (`1 City · 2 Local · 3 Impact` when multi-scale), and persistent dark contextual guide bar underneath.
- [ ] Use solid `#ffffff` surfaces for data-dense plot/table panels (no transparency bleed-through or sticky-column mismatch) and frosted `--autk-glass` for compact floating toolbars.
- [ ] Keep inspector drawer width consistent across modes, bound `max-height` so panels never overlap each other or `AutkMap`'s legend (including tall categorical legends), and animate auxiliary panels off the nearest viewport edge with `data-open="true" | "false"`.
- [ ] Apply subtle architectural corners (`5px / 6px / 8px / 10px`) and remove bubbly `999px` pill styling on toolbars and buttons.
- [ ] Remove nested bordered boxes inside toolbars and panels; prefer hairline dividers and borderless inline controls.
- [ ] Ensure all UI copy is at least `13px` (`14px` for interactive controls) with `tabular-nums` on every numeric value.
- [ ] Restrict accents to monochrome slate + primary cobalt (`#1d4ed8`), pair button `background` and `color` using `:where(...)` base rules so `.primary` always has cobalt fill + white text, and reserve red/blue strictly for signed loss/gain or diverging values.
- [ ] Polish all `AutkPlot` charts and tables with external HTML titles, tight margins, `display: block` hosts, built-in `ColorMapInterpolator` palettes (`SEQ_BLUES` / `DIV_RED_BLUE`), and matching tokens.
- [ ] Style loading overlays, progress banners, and map hints consistently with frosted glass, clear status copy, and a top-anchored initial loading spinner that never jumps as messages change height.
