<div align="center">
  <img src="https://raw.githubusercontent.com/urban-toolkit/autark/main/logo.svg" alt="Autark Logo" height="120" />

  <h1>@urban-toolkit/autk-plot</h1>

  <p><strong>D3.js-based plotting library for linked urban data views.</strong></p>

  <p>
    <a href="https://autarkjs.org/">Website</a> ·
    <a href="https://autarkjs.org/introduction.html">Docs</a> ·
    <a href="https://autarkjs.org/gallery/">Examples</a> ·
    <a href="https://autarkjs.org/demo-apps/">Demo Apps</a> ·
    <a href="https://arxiv.org/abs/2604.20759">Paper</a>
  </p>
</div>
<br>

**`@urban-toolkit/autk-plot`** provides 18+ D3.js chart types driven directly by GeoJSON feature collections, with built-in data transforms, granular provenance, brush/click linking, series grouping, and reference annotations.

## Installation

```bash
npm install @urban-toolkit/autk-plot
```

ESM, CommonJS, and browser-script builds are supported. See [Package Formats](https://github.com/urban-toolkit/autark/blob/main/.doc/PACKAGE-FORMATS.md).

## Usage

Render an interactive scatterplot with click and brush selection linked to source GeoJSON feature IDs:

```ts
import { AutkPlot, PlotEvent } from '@urban-toolkit/autk-plot';

const container = document.querySelector<HTMLElement>('#plot')!;

const plot = new AutkPlot(container, {
  type: 'scatterplot',
  collection: neighborhoodsGeojson,
  attributes: { axis: ['population', 'median_income'], color: 'borough' },
  labels: { axis: ['Population', 'Median Income'], title: 'Neighborhood Indicators' },
  ticks: { x: { format: '~s' }, y: { format: '$,.0f' } },
  events: [PlotEvent.CLICK, PlotEvent.BRUSH],
});

plot.events.on(PlotEvent.BRUSH, ({ selection }) => {
  console.log('Selected feature IDs:', selection);
});

// Highlight features programmatically (e.g., from a linked map)
plot.setSelection([0, 4, 10]);
```

## Documentation

- [User Guide (`autk-plot`)](https://autarkjs.org/autk-plot/)
- [Technical Reference](https://github.com/urban-toolkit/autark/blob/main/autk-plot/REFERENCE.md)
- [Examples Gallery](https://autarkjs.org/gallery/)
- [Demo Apps](https://autarkjs.org/demo-apps/)
- [Package Formats](https://github.com/urban-toolkit/autark/blob/main/.doc/PACKAGE-FORMATS.md)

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

<a href="https://oscur.org/"><img src="https://raw.githubusercontent.com/urban-toolkit/autark/main/oscur-logo-gray.png" alt="OSCUR: Open-Source Cyberinfrastructure for Urban Computing" width="220"></a>
