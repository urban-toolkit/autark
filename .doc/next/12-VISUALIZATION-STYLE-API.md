# Visualization style API proposal

**Status — Deferred to a future cycle.** Keep the current implementation in place. This report records a design for review. The proposed calls below are unavailable until implemented and verified.

[API alignment](09-API-ALIGNMET.md) · [Public API snapshot](10-PUBLIC-API.md) · [Urbane review](11-URBANE-API-REVIEW.md) · [Module boundaries](../archive/analytical-workflows/MODULE-INTEROPERABILITY.md)

## 1. Decision to revisit

Can an application give one map and two charts the same selection, hover and missing-value colors, then customize one chart without affecting the others?

Today, [Niterói's map](../../usecases/src/niteroi/map.ts) and [plots](../../usecases/src/niteroi/plot.ts) both set the same highlight color. The map setting belongs to one instance. The Plot setting applies to every chart using that package instance. [TaxiVis](../../usecases/src/taxivis/autkplot.ts) also sets a global highlight color when creating a scatterplot. If both dashboards share a page, a later repaint can pick up the other dashboard's choice.

**Recommendation.** Add per-chart appearance overrides and three optional Core fields. Introduce one new public method name, `AutkMap.updateStyle`, with two overloads. Preserve existing methods, defaults and event behavior. No migration should be required.

## 2. Current implementation and proposed changes

| Module | Available today | Proposed change |
| --- | --- | --- |
| [Core](../../autk-core/src/types-colormap.ts) | `StyleChange` carries `colorAttribute` and `colorMap`. | Add optional `highlightColor`, `hoverColor` and `invalidValueColor`. |
| [Map](../../autk-map/src/map.ts) | `updateThematic`, `updateColorMap` and `updateRenderInfo` operate on a layer. | Add a convenience overload that delegates to those methods. |
| [Map appearance](../../autk-map/src/map-style.ts) | `map.style` has setters for highlight, hover and invalid values. | Add a map-wide overload that delegates to those setters. |
| [Plot](../../autk-plot/src/plot.ts) | `plot.updateStyle` silently updates the color field and scale in place. | Accept appearance overrides on the individual chart and repaint it. |
| [Plot defaults](../../autk-plot/src/plot-style.ts) | Static defaults affect multiple charts. Hover uses a fixed color. | Keep static APIs and use them as fallbacks where an instance has no override. |
| [Map events](../../autk-map/src/types-events.ts) and [Plot events](../../autk-plot/src/types-events.ts) | Both expose `STYLE_CHANGE` with different emission rules. | Document origin and scope before extending notifications. Preserve existing subscribers. |
| [UI](../../autk-ui/src/coordination/linked.ts) | `linked<T>()` supports explicit application coordination. | Reuse unchanged. |
| DB and Compute | Supply data and analytical results. | No changes. |

## 3. Proposed contract

Core defines the shared data shape. Each renderer applies the properties it supports. Applications choose the views, layers and attributes that correspond.

```ts
interface StyleChange {
    // Existing fields
    colorAttribute?: string | null;
    colorMap?: ColorMapConfig;

    // Proposed fields
    highlightColor?: ColorHEX;
    hoverColor?: ColorHEX;
    invalidValueColor?: ColorHEX;
}
```

- Omitted fields preserve the current value. Only `colorAttribute: null` disables thematic coloring.
- A field path is relative to feature properties or a rendered plot row. The Map wrapper translates `height` to `properties.height`.
- A color map carries a palette and domain policy. Each view resolves that policy on its own data. Use an explicit `USER` domain for comparable colors across different populations.
- Keep map-wide appearance separate from layer encoding. Use narrower types for the overloads so a call targeting one layer cannot silently change every layer.

### Proposed Map signatures

```ts
type Appearance = Pick<StyleChange, 'highlightColor' | 'hoverColor' | 'invalidValueColor'>;
type Encoding = Pick<StyleChange, 'colorAttribute' | 'colorMap'>;

updateStyle(appearance: Appearance): void;
updateStyle(layerId: string, encoding: Encoding, options: Pick<UpdateThematicParams, 'collection'>): void;
```

The layer overload needs the source collection when binding a field. Its options should contain only the collection, since the field is already part of the encoding. Palette-only updates and clearing should continue to work through existing Map methods without a collection.

## 4. Concrete examples

### Give one chart a different highlight color

Existing code remains valid.

```ts
map.style.setHighlightColor('#ff4500');
map.style.setHoverColor('#ffcc00');
PlotStyle.setHighlightColor('#ff4500');
```

With the proposed API, an application could scope changes to these three instances.

```ts
const appearance = {
    highlightColor: '#ff4500',
    hoverColor: '#ffcc00',
    invalidValueColor: '#aaaaaa',
} satisfies Appearance;

map.updateStyle(appearance);
scatterplot.updateStyle(appearance);
histogram.updateStyle(appearance);

// Only the histogram changes.
histogram.updateStyle({ highlightColor: '#008000' });
```

An explicit chart override should take precedence over the global default. Updating a highlight must also keep partial-selection outlines and text legible. Missing values should retain their current rendering until the application supplies an override.

### Color buildings and plotted points by height

Today, the application sets the scale, binds the field and enables thematic rendering separately.

```ts
const colorMap = {
    interpolator: ColorMapInterpolator.SEQ_BLUES,
    domainSpec: { type: ColorMapDomainStrategy.USER, params: [0, 200] },
} satisfies ColorMapConfig;

map.updateColorMap('buildings', { colorMap });
map.updateThematic('buildings', { collection, property: 'properties.height' });
map.updateRenderInfo('buildings', { isColorMap: true });
plot.updateStyle({ colorAttribute: 'height', colorMap });
```

The proposed wrapper would reduce the same operation to two calls.

```ts
const encoding = { colorAttribute: 'height', colorMap } satisfies Encoding;

map.updateStyle('buildings', encoding, { collection });
plot.updateStyle(encoding);
```

Reuse Map's existing validation and identity matching. If binding fails, the wrapper must never reenable a previous field by mistake. For transformed charts, the application must translate the field to the rendered schema. Preserve the existing series color policy.

## 5. Coordination and events

[Urbane](../../usecases/src/urbane/src/app.ts) already connects the active layer, parallel coordinates and dropdown. It is the regression baseline. The application owns synchronization, including which layers participate. No module should subscribe automatically to another.

| Action | Current behavior to preserve |
| --- | --- |
| User activates a parallel coordinates axis | An opted-in Plot emits `STYLE_CHANGE` with the field or `null`, dimension, input method and selection. |
| Application calls `plot.updateStyle` | Plot repaints silently, preserving focus, selection and brushes. |
| User toggles a layer legend | Map reports the active field being cleared or restored when a portable binding exists. |
| Application updates Map's thematic field or scale | Map reports active field changes and applied scale configurations with a layer ID. |

The following proposed wiring assumes a shared field schema and a Plot configured for `PlotEvent.STYLE_CHANGE`. It routes incremental changes between mounted views.

```ts
const encodings = linked<Encoding>({ initial: {} });
encodings.connect('map', changes => {
    map.updateStyle('buildings', changes, { collection });
}, { replay: false });
encodings.connect('plot', changes => plot.updateStyle(changes), { replay: false });

map.events.on(MapEvent.STYLE_CHANGE, ({ layerId, changes }) => {
    if (layerId === 'buildings') encodings.publish(changes, 'map');
});
plot.events.on(PlotEvent.STYLE_CHANGE, ({ changes }) => {
    encodings.publish(changes, 'plot');
});

// A dropdown can send the same change to both views.
encodings.publish({ colorAttribute: 'height' });
```

`linked` skips the originating view and suppresses synchronous echoes. It retains only the last published value. Applications that mount views later must retain the complete style, merge patches and initialize new views explicitly. Applications also own teardown and asynchronous ordering.

### Open decisions before implementation

1. Should events include optional origin metadata such as `user` or `api`? Keep Plot's silent replay and Map's existing notifications compatible. Avoid duplicate notifications from the wrapper and its delegated calls.
2. How should map-wide appearance changes be observed? Existing Map subscribers expect a layer ID. Avoid inventing a layer ID or making it optional on the existing payload.
3. How should a chart remove an override and resume following global defaults? Omission already means preserve. Decide on an explicit reset convention.
4. Should Plot accept runtime `radius` and `barPadding` updates? Verify hit testing and brush behavior first. Keep these settings local to Plot.

## 6. Scope boundaries

| Property | Recommendation |
| --- | --- |
| Point radius | Map uses local planar units. Plot uses pixels. Let the app translate a shared size preference. |
| Layer opacity, borders and building height | Keep existing Map settings. Evaluate Plot opacity separately if a real application needs it. |
| Visibility, feature exclusion, filtering and selection | Preserve distinct semantics. Hiding a layer and filtering an analytical population have different effects. |
| Axis domains, ticks, layout and annotations | Keep in Plot. [Shadows](../../usecases/src/shadows/src/plot.ts) is a candidate for a separate review of chart reconstruction and domain changes. |
| Camera and projection | Keep in Map. |
| Data-driven size and opacity, universal themes and automatic synchronization | Outside this proposal. |

## 7. Implementation and verification plan

| Step | Work | Acceptance check |
| --- | --- | --- |
| 1. Core | Add the optional fields and define property semantics. | Existing configurations compile without edits. Check all dependent packages. |
| 2. Plot | Resolve appearance per instance with global fallbacks. | Two charts can differ on the same page. Repaint, resize and data replacement retain overrides, selections and brush state. |
| 3. Map | Implement both overloads through existing operations. | Compare the wrapper with direct calls for valid, missing, cleared and restored fields. Verify layer isolation. |
| 4. Events | Resolve scope, origin and notification count. | Exercise API changes, axis activation, legend toggles and synchronous echoes. Keep existing listeners working. |
| 5. Applications | Pilot isolated colors in Niterói and TaxiVis. Recheck Urbane's linked controls. | A change on one dashboard leaves the other unchanged. Compare application code before adopting each change. |
| 6. Verification | Run `make verify`, Plot and use-case browser tests, and [Urbane's WebGPU regression](../../usecases/test/urbane/urbane-colors.webgpu.ts). | Record compatibility results and any remaining limitations before release. |
