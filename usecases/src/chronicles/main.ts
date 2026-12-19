import { extent, hsl } from 'd3';
import { ColorMapDomainStrategy, type ColorHEX, type ColorMapConfig } from '@urban-toolkit/autk-core';
import type { MapPickGesture } from '@urban-toolkit/autk-map';
import { AutkPlot } from '@urban-toolkit/autk-plot';
import { bindUrl, choice, choices, custom, flag, integer, Latest, omitDefault } from '@urban-toolkit/autk-ui';
import {
  bar,
  button,
  checkbox,
  drawer,
  floatingLayout,
  loadingOverlay,
  panel,
  progressBanner,
  select,
} from '@urban-toolkit/autk-ui/dom';
import {
  database,
  initializeDatabase,
  json,
  loadLotShapes,
  loadManifest,
  lotId,
  metrics,
  queryLotGeometryIds,
  queryLots,
  queryParcelLinks,
  queryMatchingLocations,
  regionId,
  type BlockIndex,
  type Blocks,
  type Lot,
  type LotScope,
  type LotShapes,
  type Metric,
  type Neighborhoods,
  type Summary,
} from './data';
import { ChroniclesMap, type MapCollection } from './map';
import { geometryParentColors, historyColorScale, missingColor, lineageColors, type HistoryColorScale } from './color';
import { renderMatrix, type HistoryRow } from './matrix';
import { lotFilterPlots } from './lot-filter-plots';
import { emptyPlotFilters, readPlotFilters, writePlotFilters, type PlotFilters } from './lot-filter-model';
import {
  lineageLabel,
  lotAgeAt,
  parentLots,
  parcelFootprints,
  parcelHistory,
  parcelLineages,
  type Footprint,
  type ParcelLink,
} from './parcel-history';
import { lineageTimelineName, registerLineageTimeline } from './lineage-timeline';
import { highlightParcelLinks, paintFootprintOutlines, renderParcelHistory } from './parcel-history-plot';
import { cameraParam } from '../shared/camera-param';

const element = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const root = element('app');
const legends = element('map-legends');
const legend = element('legend');
const missingLegendLabel = element('missing-legend').querySelector('p')!;
missingLegendLabel.style.setProperty('--missing-color', missingColor);
const status = element('status');
const historyLoading = element('history-loading');
const results = element('results');
const controls = element('controls');
const detail = element('detail');
const historyFooter = element('history-footer');
const detailNote = element('detail-note');
const breadcrumb = element('history-breadcrumb').querySelector('ol')!;
const chart = element('chart');
const chartLegend = element('chart-legend');
const trendHeading = element('trend-heading');
const mapStatus = element('map-status');
const loading = loadingOverlay({ title: 'Preparing Urban Chronicles', fullViewport: true });
const palette: ColorHEX[] = [
  '#187e91',
  '#bb681e',
  '#6b55a4',
  '#388644',
  '#b24568',
  '#685faf',
  '#935519',
  '#4b7486',
  '#b94b37',
  '#546e25',
];
function seriesColor(index: number): ColorHEX {
  return palette[index] ?? (hsl((index * 137.508) % 360, 0.68, 0.4).formatHex() as ColorHEX);
}

type BreadcrumbItem = { label: string; open?: () => void };

function renderBreadcrumb(path: BreadcrumbItem[]) {
  const hadFocus = breadcrumb.contains(document.activeElement);
  const items = path.map(({ label, open }, index) => {
    const item = document.createElement('li');
    if (index > 0) {
      const separator = document.createElement('span');
      separator.setAttribute('aria-hidden', 'true');
      item.append(separator);
    }
    if (open && index < path.length - 1) {
      item.append(button({ label, onClick: open }).element);
    } else {
      const current = document.createElement('span');
      current.textContent = label;
      current.setAttribute('aria-current', 'page');
      current.tabIndex = -1;
      item.append(current);
    }
    return item;
  });
  breadcrumb.replaceChildren(...items);
  if (hadFocus) breadcrumb.querySelector<HTMLElement>('[aria-current]')?.focus({ preventScroll: true });
}

const layout = floatingLayout({ fullViewport: true });
layout.element.classList.add('chronicles-layout');
const compactLayout = matchMedia('(max-width: 740px)');
const shortLayout = matchMedia('(max-height: 680px)');
let historyToggle: HTMLButtonElement;
let filterToggle: HTMLButtonElement;
let syncLotFilterPlots = () => {};
const historyDrawer = drawer({
  title: 'Trends',
  side: 'right',
  open: true,
  onOpenChange(open) {
    historyToggle.setAttribute('aria-expanded', String(open));
  },
});
const filterDrawer = drawer({
  title: 'Filters',
  side: 'left',
  onOpenChange(open) {
    filterToggle.setAttribute('aria-expanded', String(open));
    syncLotFilterPlots();
  },
});
const geometryPanel = panel({ title: 'Geometry', floating: true });
geometryPanel.element.id = 'geometry-panel';
geometryPanel.element.hidden = true;
const geometryHeading = geometryPanel.header!.querySelector('h2')!;
geometryHeading.id = 'geometry-heading';
geometryPanel.element.setAttribute('aria-labelledby', geometryHeading.id);
const geometryStatus = document.createElement('p');
geometryStatus.className = 'description';
geometryStatus.setAttribute('role', 'status');
const geometryChart = document.createElement('div');
geometryPanel.body.append(geometryStatus, geometryChart);
historyDrawer.element.id = 'history-drawer';
filterDrawer.element.id = 'filter-drawer';
filterDrawer.body.append(element('lot-filters'));
historyDrawer.body.append(element('analysis'));
historyDrawer.header.append(historyLoading);
historyDrawer.element.append(historyFooter);
historyToggle = button({
  label: 'Trends',
  onClick: () => historyDrawer.setOpen(!historyDrawer.isOpen()),
}).element;
filterToggle = button({
  label: 'Filters',
  onClick: () => filterDrawer.setOpen(!filterDrawer.isOpen()),
}).element;
historyToggle.setAttribute('aria-expanded', 'true');
historyToggle.setAttribute('aria-controls', historyDrawer.element.id);
filterToggle.setAttribute('aria-expanded', 'false');
filterToggle.setAttribute('aria-controls', filterDrawer.element.id);
for (const [panel, trigger] of [
  [historyDrawer, historyToggle],
  [filterDrawer, filterToggle],
] as const) {
  panel.closeButton.addEventListener('click', () => trigger.focus());
  panel.element.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || !panel.isOpen()) return;
    event.preventDefault();
    panel.setOpen(false);
    trigger.focus();
  });
}
layout.stage.append(element('map-frame'));
layout.slots.bottomLeft.append(legends);
layout.slots.topLeft.append(
  root.querySelector('header')!,
  bar({
    ariaLabel: 'Analysis panels',
    items: [filterToggle, historyToggle],
  }).element,
);
const trendsStack = document.createElement('div');
trendsStack.className = 'trends-stack';
trendsStack.append(historyDrawer.element, geometryPanel.element);
layout.element.append(trendsStack, filterDrawer.element);
root.append(layout.element);
loading.setState('Loading the Brooklyn MapPLUTO history…');
element('startup-loading').replaceWith(loading.element);

const measures = {
  ...metrics,
  lotAge: { label: 'Lot age', unit: 'Years since first recorded' },
  parentLot: { label: 'Lot lineage', unit: '' },
} as const;
type Measure = keyof typeof measures;
const isLotMeasure = (measure: string | null) => measure === 'lotAge' || measure === 'parentLot';

type Series<T = number> = {
  id: string;
  label: string;
  values: { timestamp: string; value: T }[];
  color: ColorHEX;
  links?: ParcelLink[];
};
type Centering = 'now' | 'after-click';
const digits = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });
const compact = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 2 });
const empty = '—';
let plot: AutkPlot | undefined;
let trendSignature: string | undefined;
let matrix: ReturnType<typeof renderMatrix> | undefined;

function label(text: string, className?: string) {
  const el = document.createElement('p');
  if (className) el.className = className;
  el.textContent = text;
  return el;
}

function field(name: string, control: HTMLElement) {
  const wrapper = document.createElement('label');
  wrapper.append(name, control);
  return wrapper;
}

function valueAt(history: Summary[], year: number, metric: Metric) {
  return history.find((item) => item.year === year)?.[metric] ?? null;
}

function changeAt(history: Summary[], year: number, base: number, metric: Metric) {
  const current = valueAt(history, year, metric);
  const previous = valueAt(history, base, metric);
  return current !== null && previous !== null ? current - previous : null;
}

function group<T, K>(rows: T[], key: (row: T) => K) {
  const groups = new Map<K, T[]>();
  for (const row of rows) {
    const id = key(row);
    const members = groups.get(id) ?? [];
    if (!groups.has(id)) groups.set(id, members);
    members.push(row);
  }
  return groups;
}

function format(value: number | null, metric: Measure, signed = false, short = false) {
  if (value === null) return empty;
  const sign = value < 0 ? '−' : value > 0 && signed ? '+' : '';
  const number = (short ? compact : digits).format(Math.abs(value));
  if (metric === 'lotAge') return `${number} ${short ? 'yr' : value === 1 ? 'year' : 'years'}`;
  const measure = measures[metric];
  return `${sign}${'symbol' in measure ? measure.symbol : ''}${number}`;
}

function trend<T extends number | string | null>(
  series: Series<T>[],
  years: number[],
  metric: Measure,
  removeSeries: (id: string) => void,
) {
  const features = series.flatMap(({ id, label, values, color, links }) =>
    values.length
      ? [{ type: 'Feature' as const, geometry: null, properties: { id, label, values, color, links } }]
      : [],
  );
  const height = compactLayout.matches ? (shortLayout.matches ? 102 : 150) : shortLayout.matches ? 168 : 215;
  const signature = JSON.stringify([metric, height, years, features]);
  if (plot && trendSignature === signature) return;

  plot?.destroy();
  plot = undefined;
  const previous = Array.from(chartLegend.querySelectorAll('button'));
  const focusedIndex = previous.findIndex((entry) => entry === document.activeElement);
  chart.dataset.empty = String(features.length === 0);
  const [low, high] = extent(
    features.flatMap(({ properties }) =>
      properties.values.map(({ value }) => value).filter((value): value is T & number => typeof value === 'number'),
    ),
  );
  // Frame the plotted observations so changes in high-valued series stay visible.
  let yDomain: [number, number] | undefined;
  if (low !== undefined && high !== undefined) {
    const pad = low === high ? Math.max(Math.abs(low) * 0.02, 1) : (high - low) * 0.06;
    yDomain = [low >= 0 ? Math.max(0, low - pad) : low - pad, high + pad];
  }
  const domain = features.map((item) => item.properties.label);
  const legendButtons = features.map(({ properties: { id, label } }) => {
    const action = `Remove ${label} from the chart`;
    const entry = button({ label, title: action, onClick: () => removeSeries(id) }).element;
    entry.setAttribute('aria-label', action);
    entry.dataset.series = id;
    return entry;
  });
  const entries = legendButtons.map((control, index) => {
    const entry = document.createElement('li');
    entry.style.setProperty('--series-dot', features[index].properties.color);
    entry.append(control);
    return entry;
  });
  chartLegend.replaceChildren(...entries);
  if (focusedIndex >= 0) {
    const focusedId = previous[focusedIndex].dataset.series;
    const next =
      legendButtons.find((entry) => entry.dataset.series === focusedId) ??
      legendButtons[Math.min(focusedIndex, legendButtons.length - 1)] ??
      trendHeading;
    next.focus({ preventScroll: true });
  }
  if (metric === 'parentLot') {
    registerLineageTimeline();
    plot = new AutkPlot(chart, {
      type: 'registered',
      plot: lineageTimelineName,
      collection: { type: 'FeatureCollection', features },
      attributes: { axis: ['values'] },
      scales: { x: { domain: years.map(String) } },
      margins: { left: 86, right: 15, top: 8, bottom: 33 },
      width: 'auto',
      height,
    });
    trendSignature = signature;
    return;
  }
  plot = new AutkPlot(chart, {
    type: 'linechart',
    collection: { type: 'FeatureCollection', features },
    attributes: { axis: ['values', '@transform'], series: 'label' },
    transform: { preset: 'reduce-series', options: { reducer: 'sum' } },
    labels: { axis: ['', measures[metric].unit], title: ' ' },
    scales: { x: { domain: years.map(String) }, y: yDomain && { domain: yDomain } },
    ticks: { y: { format: '~s' } },
    style: {
      radius: 3,
      colorMap: features.length
        ? {
            type: 'categorical',
            colors: features.map(({ properties }) => properties.color),
            domainSpec: { type: ColorMapDomainStrategy.USER, params: domain },
          }
        : undefined,
    },
    margins: { left: 55, right: 15, top: 8, bottom: 33 },
    width: 'auto',
    height,
  });
  trendSignature = signature;
}

function renderLegend(host: HTMLElement, titleText: string, metric: Measure, scale: HistoryColorScale) {
  const title = document.createElement('strong');
  title.textContent = titleText;
  const ramp = document.createElement('div');
  ramp.className = 'legend-ramp';
  ramp.style.backgroundImage = scale.gradient;
  const ends = document.createElement('div');
  ends.className = 'legend-labels';
  for (const [index, value] of scale.domain.entries()) {
    const tick = document.createElement('span');
    const prefix = index === 0 && value !== 0 ? '≤ ' : index === scale.domain.length - 1 ? '≥ ' : '';
    tick.textContent = `${prefix}${value === 0 ? '0' : format(value, metric, !scale.levels, true)}`;
    ends.append(tick);
  }
  host.replaceChildren(title, ramp, ends);
}

async function start() {
  const [manifest, neighborhoods, db] = await Promise.all([
    loadManifest(),
    json<Neighborhoods>('neighborhoods.json.gz'),
    initializeDatabase(),
  ]);
  if (!db) throw new Error('The browser database could not start.');
  const years = manifest.releaseDetails.map((release) => release.year);
  const yearLabels = years.map(String);
  const boroughs = new Map(manifest.boroughs.map(({ id, name }) => [id, name]));
  const regions = new Map(manifest.regions.map((region) => [region.id, region]));
  const boroughPartitions = new Map(
    Array.from(
      group(
        manifest.regions.filter(({ detail }) => detail),
        ({ borough }) => borough,
      ),
      ([borough, areas]) => [borough, areas.map(({ id }) => id)],
    ),
  );
  function lotScope(borough: string, area: string, block: number | null): LotScope {
    const region = regions.get(area);
    if (region?.borough === borough && region.detail) {
      return block === null ? { kind: 'neighborhood', region: area } : { kind: 'block', region: area, block };
    }
    return { kind: 'borough', regions: boroughPartitions.get(borough) ?? [] };
  }
  const defaultBorough = boroughs.has('BK') ? 'BK' : manifest.boroughs[0].id;
  const blockId = /^\d{1,5}$/;
  const featureId = (id: string) => regionId.test(id) || lotId.test(id) || blockId.test(id);
  const defaultYear = yearLabels[yearLabels.length - 1];
  const view = choices(
    {
      borough: omitDefault(choice([...boroughs.keys()], defaultBorough)),
      year: omitDefault(choice(yearLabels, defaultYear)),
      base: omitDefault(choice(['previous', ...yearLabels], 'previous')),
      metric: omitDefault(choice(Object.keys(measures) as Measure[], 'assessland')),
      mode: omitDefault(choice(['change', 'value'], 'change')),
      sort: omitDefault(choice(['', 'name-desc', ...yearLabels], '')),
      ascending: flag(),
      focus: custom(
        (raw) => (raw && featureId(raw) ? raw : null),
        (value) => value,
      ),
      area: omitDefault(choice(['', ...regions.keys()], '')),
      showLots: flag(),
      lines: custom<readonly string[]>(
        (raw) => Object.freeze([...new Set((raw ?? '').split(',').filter(featureId))]),
        (ids) => (ids.length ? ids.join(',') : null),
      ),
      block: integer({ min: 0, max: 99999, fallback: null }),
      lot: custom(
        (raw) => (raw && lotId.test(raw) ? raw : null),
        (value) => value,
      ),
      histograms: custom(readPlotFilters, writePlotFilters),
      camera: cameraParam(),
    },
    {
      edit(patch, previous) {
        const next = { ...patch };
        if (patch.borough !== undefined && patch.borough !== previous.borough) {
          return {
            ...next,
            area: '',
            block: null,
            lot: null,
            metric: isLotMeasure(next.metric ?? previous.metric) ? 'assessland' : (next.metric ?? previous.metric),
            histograms: emptyPlotFilters,
            camera: null,
            focus: null,
            lines: [],
          };
        }
        if (patch.area !== undefined && patch.area !== previous.area) {
          next.block = patch.block ?? null;
          next.lot = patch.lot ?? null;
          next.camera = null;
          next.focus = null;
        }
        if (patch.block !== undefined && patch.block !== previous.block) {
          next.lot = patch.lot ?? null;
          next.camera = null;
          next.focus = null;
        }
        if (
          (next.block === null || (next.block === undefined && previous.block === null)) &&
          isLotMeasure(next.metric ?? previous.metric)
        )
          next.metric = 'assessland';
        return next;
      },
    },
  );
  // Convert earlier share links before the URL binding applies its defaults.
  function normalizeShareUrl() {
    const url = new URL(location.href);
    const params = new URLSearchParams(url.hash.slice(1));
    const original = params.toString();
    if (params.get('detail') === 'lots' && !params.has('showLots')) params.set('showLots', '1');
    params.delete('detail');
    params.delete('landUse');
    params.delete('minArea');
    if (params.get('colorByParent') === '1') params.set('metric', 'parentLot');
    params.delete('colorByParent');
    if (isLotMeasure(params.get('metric')) && (!params.has('block') || !params.has('area'))) params.delete('metric');
    const mode = params.get('mode');
    const reference = params.get('base');
    if (mode === 'levels' || (mode === null && reference === '')) {
      params.set('mode', 'value');
      if (reference === '') params.delete('base');
    } else if (mode === 'fixed') {
      params.delete('mode');
      if (reference === null && yearLabels.length > 1) params.set('base', yearLabels[yearLabels.length - 2]);
    } else if (mode === 'yearly') {
      params.delete('mode');
      params.delete('base');
    }
    const normalized = params.toString();
    if (normalized === original) return;
    url.hash = normalized.replace(/%2C/g, ',');
    history.replaceState(history.state, '', url);
  }
  normalizeShareUrl();
  window.addEventListener('popstate', normalizeShareUrl);
  window.addEventListener('hashchange', normalizeShareUrl);
  const unbind = bindUrl(view, { part: 'hash' });
  const nav = { history: 'push' } as const;
  const openArea = (area: string) =>
    view.update(
      {
        area,
        block: null,
        lot: null,
      },
      nav,
    );
  const openBlock = (block: number | null) => view.update({ block, lot: null }, nav);
  const clearLot = () => view.update({ lot: null, focus: null, camera: null }, { ...nav, source: 'block-crumb' });
  const setSeriesPinned = (id: string, pinned: boolean) => {
    const lines = view.value.lines;
    view.set('lines', pinned ? [...lines, id] : lines.filter((line) => line !== id), { ...nav, source: 'series' });
  };

  const yearTitle = (id: string) =>
    manifest.releaseDetails.find((release) => String(release.year) === id)?.edition ?? '';
  const grid = document.createElement('div');
  grid.className = 'filters';
  const setBorough = select(view, 'borough', { label: 'Borough', text: (id) => boroughs.get(id)!, ...nav });
  const setShowLots = checkbox(view, 'showLots', {
    label: 'Show lots',
    className: 'map-lots-control',
    title: 'Overlay lot outlines for the current borough or neighborhood',
    disabled: ({ block }) => block !== null,
    ...nav,
  });
  const place = field('Borough', setBorough.element);
  place.className = 'map-place-control';
  const placeBar = bar({ ariaLabel: 'Map borough', items: [place, setShowLots.element] });
  placeBar.element.classList.add('map-place-bar');
  const outlineProgress = progressBanner();
  layout.slots.bottomCenter.append(outlineProgress.element, placeBar.element);
  const setMetric = select(view, 'metric', { label: 'Measure', text: (id) => measures[id].label, ...nav });

  const setMode = select(view, 'mode', {
    label: 'Matrix mode',
    disabled: ({ metric }) => metric === 'parentLot',
    text: (id) => (id === 'change' ? 'Change' : 'Value'),
    ...nav,
  });
  const setBase = select(view, 'base', {
    label: 'Reference year',
    disabled: ({ metric }) => metric === 'parentLot',
    text: (id) => (id === 'previous' ? 'Previous' : `${id} · ${yearTitle(id)}`),
    ...nav,
  });
  const modeField = field('Matrix mode', setMode.element);
  const baseField = field('Reference year', setBase.element);
  grid.append(field('Measure', setMetric.element), modeField, baseField);
  function syncMeasureControls(lotLevel: boolean) {
    setShowLots.element.hidden = lotLevel;
    for (const option of setMetric.element.options) {
      option.hidden = option.disabled = !lotLevel && isLotMeasure(option.value);
    }
    const hideComparison = lotLevel && view.value.metric === 'lotAge';
    modeField.hidden = hideComparison;
    baseField.hidden = hideComparison;
  }
  syncMeasureControls(view.value.block !== null);
  const filtersTip = label('This borough has no published lot records.', 'description');
  const filterScope = label('', 'description');
  filterScope.hidden = true;
  const filterPlotsHost = document.createElement('section');
  filterPlotsHost.setAttribute('aria-label', 'Lot filter plots');
  element('lot-filters').append(filtersTip, filterScope, filterPlotsHost);
  const plotFilterPanel = lotFilterPlots(filterPlotsHost, (filters) => view.set('histograms', filters, nav));
  syncLotFilterPlots = () => {
    const { area, borough, block, year, histograms } = view.value;
    const scope = boroughPartitions.has(borough)
      ? { borough, lots: lotScope(borough, area, block), year: Number(year) }
      : null;
    plotFilterPanel.sync(scope, histograms, filterDrawer.isOpen());
  };
  syncLotFilterPlots();

  controls.append(grid);

  let map: ChroniclesMap | undefined;
  const mapCanvas = element<HTMLCanvasElement>('map');
  const mapAdapter = new ChroniclesMap(mapCanvas);
  const { selection, hover } = mapAdapter.interactionColors;
  root.style.setProperty('--map-selection-color', selection);
  root.style.setProperty('--map-hover-color', hover);
  type MapScope = 'borough' | 'blocks' | 'lots';
  let previousFrame = '';
  function visibleMap() {
    const { width, height } = mapCanvas.getBoundingClientRect();
    const history = !geometryPanel.element.hidden ? trendsStack : historyDrawer.isOpen() ? historyDrawer.element : null;
    const filters = filterDrawer.isOpen() ? filterDrawer.element : null;
    const canvasRect = mapCanvas.getBoundingClientRect();
    if (compactLayout.matches) {
      const above = Math.min(history?.offsetTop ?? height, filters?.offsetTop ?? height);
      const below = Math.max(
        history ? history.offsetTop + history.offsetHeight : 0,
        filters ? filters.offsetTop + filters.offsetHeight : 0,
      );
      const toolbarBottom = layout.slots.topLeft.getBoundingClientRect().bottom - canvasRect.top;
      const top = Math.min(toolbarBottom, above - 1);
      return height - below > above - top
        ? { left: 0, top: Math.max(below, top), right: width, bottom: height }
        : { left: 0, top, right: width, bottom: above };
    }
    const left = filters ? filters.offsetLeft + filters.offsetWidth : 0;
    const right = history?.offsetLeft ?? width;
    if (left < right) return { left, top: 0, right, bottom: height };
    const below = Math.max(
      history ? history.offsetTop + history.offsetHeight : 0,
      filters ? filters.offsetTop + filters.offsetHeight : 0,
    );
    return below < height
      ? { left: 0, top: below, right: width, bottom: height }
      : { left: 0, top: 0, right, bottom: height };
  }
  const onLayoutChange = () => {
    syncSeries();
    if (!view.value.camera) map?.frame(visibleMap(), { focus: view.value.lot ?? view.value.focus });
  };
  compactLayout.addEventListener('change', onLayoutChange);
  const onChartHeightChange = () => syncSeries();
  shortLayout.addEventListener('change', onChartHeightChange);
  const requests = new Latest();
  const outlineRequests = new Latest();
  let pickFeature: (id: string | null, gesture: MapPickGesture) => void = () => {};
  let syncSelection: (centering?: Centering) => boolean = () => false;
  const mapReady = mapAdapter.init(neighborhoods).then(
    () => {
      map = mapAdapter;
      map.onCameraEnd((camera) => view.set('camera', camera, { history: 'replace', source: 'camera' }));
      map.onHover((id) => trackHover(id, Number(view.value.year), false));
      map.onPick((id, gesture) => pickFeature(id, gesture));
    },
    (error: unknown) => {
      console.warn(error);
      mapAdapter.destroy();
      mapStatus.textContent = 'The map requires WebGPU. The data history is available.';
      mapStatus.hidden = false;
    },
  );

  let trackedLinks: readonly ParcelLink[] = [];
  let hoverKey: string | null = null;

  function paintTracking() {
    const { lot, year } = view.value;
    const selectedKey = lot ? `${year}/${lot}` : null;
    const key = hoverKey ?? selectedKey;
    const related = new Set<string>();
    if (key) {
      for (const { from, to } of trackedLinks) {
        if (from === key) related.add(to);
        if (to === key) related.add(from);
      }
    }
    const trackedYear = hoverKey?.split('/')[0] ?? year;
    const yearPrefix = `${trackedYear}/`;
    for (const host of [chart, detail, geometryChart]) {
      for (const node of host.querySelectorAll<SVGElement>('[data-observation], .parcel-footprint, .parcel-merge')) {
        const { observation, lot, start, end } = node.dataset;
        const keys = observation
          ? [observation]
          : Array.from({ length: Number(end) - Number(start) + 1 }, (_, offset) => `${Number(start) + offset}/${lot}`);
        const active = key !== null && keys.includes(key);
        const adjacent = keys.some((candidate) => related.has(candidate));
        const timelinePoint = node.classList.contains('lineage-point');
        const selectedPoint = timelinePoint && observation === selectedKey;
        const inTrackedYear = timelinePoint && observation?.startsWith(yearPrefix) === true;
        node.toggleAttribute('data-tracked', active);
        node.toggleAttribute('data-related', adjacent);
        if (timelinePoint) {
          node.toggleAttribute('data-year-tracked', inTrackedYear);
          node.setAttribute('aria-pressed', String(selectedPoint));
        }
      }
      for (const node of host.querySelectorAll<SVGElement>('.lineage-edge')) {
        const { from, to } = node.dataset;
        node.toggleAttribute('data-tracked', key !== null && (from === key || to === key));
        node.toggleAttribute('data-year-tracked', Boolean(from?.startsWith(yearPrefix) || to?.startsWith(yearPrefix)));
      }
      for (const node of host.querySelectorAll<HTMLElement>('[data-track-year]')) {
        node.toggleAttribute('data-year-tracked', node.dataset.trackYear === trackedYear);
      }
    }
    highlightParcelLinks(geometryChart, hoverKey);
    paintFootprintOutlines(geometryChart);
  }

  function trackHover(id: string | null, year = Number(view.value.year), paintMap = true) {
    hoverKey = id ? `${year}/${id}` : null;
    matrix?.setHover(id, year);
    if (paintMap) {
      const activeYear = Number(view.value.year);
      const ids = new Set<string>();
      if (id && year === activeYear) ids.add(id);
      for (const { from, to } of id ? trackedLinks : []) {
        const adjacent = from === hoverKey ? to : to === hoverKey ? from : null;
        const [target, lot] = adjacent?.split('/') ?? [];
        if (Number(target) === activeYear) ids.add(lot);
      }
      map?.hoverLots([...ids]);
    }
    paintTracking();
  }

  let selectTimeline = (_id: string, _year: number) => {};
  for (const [host, selector] of [
    [chart, '.lineage-point'],
    [geometryChart, '.parcel-footprint'],
  ] as const) {
    const target = (node: EventTarget | null) => (node instanceof Element ? node.closest<SVGElement>(selector) : null);
    const observe = (node: SVGElement) => {
      const { observation, lot, start, end } = node.dataset;
      if (observation) {
        const [year, id] = observation.split('/');
        trackHover(id, Number(year));
      } else if (lot) {
        const year = Number(view.value.year);
        trackHover(lot, year >= Number(start) && year <= Number(end) ? year : Number(start));
      }
    };
    for (const [enter, leave] of [
      ['pointerover', 'pointerout'],
      ['focusin', 'focusout'],
    ]) {
      host.addEventListener(enter, (event) => {
        const node = target(event.target);
        if (node) observe(node);
      });
      host.addEventListener(leave, (event) => {
        if (target(event.target)) trackHover(null);
      });
    }
  }
  function activateTimeline(event: Event) {
    const node = (event.target as Element).closest<SVGElement>('.lineage-point');
    if (!node) return;
    if (event instanceof KeyboardEvent && event.key !== 'Enter' && event.key !== ' ') return;
    event.preventDefault();
    const [year, id] = node.dataset.observation!.split('/');
    selectTimeline(id, Number(year));
  }
  chart.addEventListener('click', activateTimeline);
  chart.addEventListener('keydown', activateTimeline);

  type ParcelData = {
    block: number;
    history: Map<string, Lot[]>;
    byYear: Map<number, Lot[]>;
    geometry: LotShapes['features'];
  };
  // Keep the active neighborhood and drilled-down block data across year changes.
  let cached: { area: string; index: BlockIndex; blocks: Blocks; parcels?: ParcelData } | null = null;
  type GeometryContext = { area: string; parcels: ParcelData };
  let geometryContext: GeometryContext | null = null;
  let geometryAnchor: { parcels: ParcelData; lot: string } | null = null;
  let geometryPlot: AutkPlot | undefined;
  const geometryRequests = new Latest();
  const geometryLifetime = new AbortController();
  const blockGraphs = new WeakMap<
    ParcelData,
    Promise<{
      footprints: Footprint[];
      links: ParcelLink[];
      parents: Map<string, string>;
      lineages: Map<string, string>;
      groupColors: Map<string, ColorHEX>;
    }>
  >();

  function loadBlockGraph(parcels: ParcelData) {
    let graph = blockGraphs.get(parcels);
    if (!graph) {
      const footprints = parcelFootprints([...parcels.history.values()].flat(), parcels.geometry);
      graph = queryParcelLinks(footprints, years, geometryLifetime.signal)
        .then((links) => {
          const parents = parentLots(links);
          const lineages = parcelLineages(links);
          return { footprints, links, parents, lineages, groupColors: lineageColors(lineages) };
        })
        .catch((error) => {
          blockGraphs.delete(parcels);
          throw error;
        });
      blockGraphs.set(parcels, graph);
    }
    return graph;
  }

  function syncGeometry(pending = false) {
    const { area, block, lot } = view.value;
    geometryPanel.element.hidden = !lot;
    const context = geometryContext;
    if (!lot || context?.area !== area || context.parcels.block !== block) {
      geometryRequests.cancel();
      geometryPlot?.destroy();
      geometryPlot = undefined;
      geometryAnchor = null;
      geometryPanel.setSubtitle(lot ? `BBL ${lot}` : '');
      geometryStatus.textContent = !lot
        ? 'Select a lot to see its historical footprints.'
        : pending
          ? 'Loading parcel footprints…'
          : 'No historical footprints are available for this lot.';
      return;
    }
    const { parcels } = context;
    if (geometryAnchor?.parcels === parcels && geometryPlot) {
      paintGeometrySelection();
      return;
    }
    const current = geometryRequests.start();
    geometryAnchor ??= { parcels, lot };
    const anchor = geometryAnchor.lot;
    geometryPlot?.destroy();
    geometryPlot = undefined;
    geometryPanel.setSubtitle(`BBL ${lot} · Colored by inferred parent`);
    geometryStatus.textContent = 'Finding overlapping footprints…';
    const graph = loadBlockGraph(parcels);
    void graph
      .then(({ footprints, links, parents, lineages }) => {
        if (!current()) return;
        if (!footprints.some((item) => item.lot === anchor)) {
          geometryStatus.textContent = 'No historical footprints are available for this lot.';
          return;
        }
        geometryStatus.textContent = '';
        trackedLinks = links;
        const history = parcelHistory(footprints, links, years, anchor, parents);
        const parentColors = geometryParentColors(
          history.periods.flatMap(({ lots }) => lots.flatMap(({ parent }) => (parent ? [parent] : []))),
        );
        geometryPlot = renderParcelHistory(
          geometryChart,
          footprints,
          {
            ...history,
            parentColors,
            lineages,
            isCurrent: (lot, start, end) =>
              view.value.lot === lot && start <= Number(view.value.year) && Number(view.value.year) <= end,
          },
          (id, start, end) => {
            const year = Number(view.value.year);
            const target = year >= start && year <= end ? year : start;
            const previous = view.value;
            view.update(
              { lot: id, focus: null, year: String(target), camera: null },
              { ...nav, source: 'geometry-feature' },
            );
            if (view.value === previous) syncSelection('now');
          },
        );
        paintGeometrySelection();
      })
      .catch((error: unknown) => {
        if (!current()) return;
        console.warn(error);
        geometryStatus.textContent = 'Could not load parcel history.';
        geometryStatus.append(' ', button({ label: 'Retry', onClick: () => syncGeometry() }).element);
      });
  }

  function paintGeometrySelection() {
    const { lot, year } = view.value;
    let active: SVGPathElement | undefined;
    if (lot) geometryPanel.setSubtitle(`BBL ${lot} · Colored by inferred parent`);
    for (const node of geometryChart.querySelectorAll<SVGPathElement>('.parcel-footprint')) {
      const current =
        node.dataset.lot === lot &&
        Number(node.dataset.start) <= Number(year) &&
        Number(year) <= Number(node.dataset.end);
      node.setAttribute('aria-pressed', String(current));
      node.toggleAttribute('data-current', current);
      if (current) active = node;
    }
    paintTracking();
    if (!active) return;
    const body = geometryPanel.body;
    const viewport = body.getBoundingClientRect();
    const footprint = active.getBoundingClientRect();
    if (footprint.top < viewport.top || footprint.bottom > viewport.bottom) {
      body.scrollTop += (footprint.top + footprint.bottom - viewport.top - viewport.bottom) / 2;
    }
  }

  let outlineGeometry: { area: string; features: LotShapes['features'] } | null = null;
  let outlineKey: string | null = null;
  let updateLotOutlines = () => {};

  async function syncLotOutlines(areas: readonly string[], year: number, filters: PlotFilters) {
    const activeMap = map;
    const key = areas.length ? JSON.stringify([areas, year, filters]) : null;
    if (!activeMap || key === outlineKey) return;
    outlineKey = key;
    const current = outlineRequests.start();
    activeMap.clearLotOutlines();
    mapStatus.hidden = true;
    if (!areas.length) {
      outlineProgress.hide();
      return;
    }

    outlineProgress.show('Loading lot outlines…');
    try {
      const rows = await queryLotGeometryIds(areas, year, filters, current.signal);
      if (!current()) return;
      const neighborhoods = [...group(rows, (row) => row.region)];
      async function geometry(region: string, matches: typeof rows) {
        const ids = new Set(matches.map(({ id }) => id));
        if (outlineGeometry?.area === region) {
          return outlineGeometry.features.filter(({ properties }) => ids.has(properties.id));
        }
        const index =
          cached?.area === region ? cached.index : await json<BlockIndex>(`${region}/index.json`, current.signal);
        current.signal.throwIfAborted();
        const shards =
          areas.length === 1 ? Object.values(index.shapes) : matches.map(({ block }) => index.shapes[block]);
        const features = await loadLotShapes(region, shards, current.signal);
        if (current() && areas.length === 1) outlineGeometry = { area: region, features };
        return features.filter(({ properties }) => ids.has(properties.id));
      }

      // Limit concurrent geometry work and let the browser paint between neighborhoods.
      const batchSize = 3;
      let loaded = 0;
      for (let offset = 0; offset < neighborhoods.length; offset += batchSize) {
        const batch = neighborhoods.slice(offset, offset + batchSize);
        const shapes = await Promise.all(batch.map(([region, matches]) => geometry(region, matches)));
        if (!current()) return;
        for (const [index, [region]] of batch.entries()) {
          activeMap.addLotOutlines(region, shapes[index]);
          loaded++;
          if (neighborhoods.length > 1)
            outlineProgress.setMessage(`Loading lot outlines… ${loaded}/${neighborhoods.length}`);
          await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
          if (!current()) return;
        }
      }
    } catch (error) {
      if (!current()) return;
      activeMap.clearLotOutlines();
      console.warn(error);
      mapStatus.textContent = 'Could not load lot outlines. Toggle Show lots to retry.';
      mapStatus.hidden = false;
    } finally {
      if (current()) outlineProgress.hide();
    }
  }

  const all = group(manifest.history, (row) => row.region);
  const neighborhoodRows = group(
    manifest.regions.map(({ id, name, borough }) => ({
      id,
      borough,
      label: name,
      history: all.get(id) ?? [],
      open: () => openArea(id),
    })),
    (row) => row.borough,
  );
  const boroughShapes = group(neighborhoods.features, (feature) => regions.get(feature.properties.id)?.borough ?? '');
  let syncSeries = () => {};

  function showMap(
    key: string,
    collection: MapCollection,
    metric: Measure,
    year: number,
    baseline: number | null,
    scale: HistoryColorScale,
    selected: string | null,
    restoreCamera: boolean,
    centering?: Centering,
    parentColors?: ColorMapConfig,
  ) {
    legends.hidden = !map || !collection.features.length;
    if (!map) return;
    const scopeChanged = key !== previousFrame;
    const pose = restoreCamera ? view.value.camera : null;
    map.show(collection, scale, (n) => format(n, metric, !scale.levels), parentColors);
    if (scopeChanged || restoreCamera) {
      map.frame(visibleMap(), {
        fit: collection.features.length > 0 && (scopeChanged || (!pose && !selected)),
        animate: previousFrame !== '',
        pose,
        focus: selected,
      });
    } else if (centering) {
      map.center(selected, visibleMap(), centering === 'after-click');
    }
    if (collection.features.length) previousFrame = key;
    map.pick(selected);
    if (legends.hidden) return;
    missingLegendLabel.textContent = parentColors ? 'No linked lot IDs' : 'No value';
    if (parentColors) {
      const title = document.createElement('strong');
      title.textContent = `Lot lineage · ${year}`;
      legend.replaceChildren(title);
      return;
    }
    renderLegend(
      legend,
      `${measures[metric].label} · ${baseline === null ? year : baseline === year ? `${year} reference` : `${year} vs ${baseline}`}`,
      metric,
      scale,
    );
    if (metric === 'lotAge') {
      legend.append(label(`Years since first recorded (${years[0]} onward)`, 'legend-age-note'));
    }
  }

  async function refresh(restoreCamera = false, centering?: Centering) {
    const current = requests.start();
    const { borough, metric, mode, sort, ascending, histograms } = view.value;
    const boroughName = boroughs.get(borough)!;
    const requested = regions.get(view.value.area);
    const region = requested?.borough === borough ? requested : undefined;
    const area = region?.id ?? '';
    const hasDetail = region?.detail ?? false;
    const block = hasDetail ? view.value.block : null;
    const lot = block === null ? null : view.value.lot;
    let activeBlock: number | null = null;
    const year = Number(view.value.year);
    let nextGeometryContext: GeometryContext | null = null;
    const reference = view.value.base;
    const isAge = metric === 'lotAge';
    const isParent = metric === 'parentLot';
    const levels = isAge || mode === 'value';
    const lineMode = levels && !isAge ? 'change' : 'value';
    const baselineAt = (target: number, display = mode) =>
      isAge || isParent || display === 'value'
        ? null
        : reference === 'previous'
          ? (years[years.indexOf(target) - 1] ?? null)
          : Number(reference);
    const baseline = baselineAt(year);
    const name = region?.name ?? boroughName;
    function showBreadcrumb(currentBlock: number | null) {
      const path: BreadcrumbItem[] = [{ label: boroughName, open: () => openArea('') }];
      if (area) path.push({ label: name, open: () => openBlock(null) });
      if (currentBlock !== null) {
        path.push({ label: `Block ${currentBlock}`, open: clearLot });
        if (lot) path.push({ label: `Lot ${lot}` });
      }
      historyFooter.hidden = false;
      renderBreadcrumb(path);
    }
    const atYear = (history: Summary[], target: number, display = mode) => {
      if (metric === 'parentLot') return null;
      if (metric === 'lotAge') return lotAgeAt(history, target);
      if (display === 'value') return valueAt(history, target, metric);
      const base = baselineAt(target, display);
      return base !== null ? changeAt(history, target, base, metric) : null;
    };
    const value = (history: Summary[]) => atYear(history, year);
    const canFilter = boroughPartitions.has(borough);
    filtersTip.hidden = canFilter;
    filterScope.hidden = !canFilter;
    filterScope.textContent = `Lots in ${year}`;
    status.hidden = true;
    historyLoading.textContent = 'Updating analysis…';
    results.setAttribute('aria-busy', 'true');
    try {
      async function matchingIds(scope: LotScope, level: 'neighborhood' | 'block' | 'lot') {
        if (!histograms.conditions.length) return null;
        const rows = await queryMatchingLocations(scope, level, year, histograms, current.signal);
        return new Set(rows.map(({ id }) => id));
      }
      let scopeRows: HistoryRow[] = neighborhoodRows.get(borough) ?? [];
      let visibleIds: Set<string> | null = null;
      let parentColors: ColorMapConfig | undefined;
      let parents: Map<string, string> | undefined;
      let footprints: Footprint[] = [];
      let links: ParcelLink[] = [];
      let lineages: ReadonlyMap<string, string> = new Map();
      let groupColors: ReadonlyMap<string, ColorHEX> = new Map();
      let scopeName = name;
      let kind: MapScope = 'borough';
      let heading = 'Neighborhood';
      let note = area && !hasDetail ? 'This area has no published lot detail.' : '';
      let shapes: MapCollection = {
        type: 'FeatureCollection',
        features: (boroughShapes.get(borough) ?? []).map((feature) => ({
          ...feature,
          properties: {
            id: feature.properties.id,
            label: regions.get(feature.properties.id)!.name,
            value: value(all.get(feature.properties.id) ?? []),
          },
        })),
      };

      if (hasDetail) {
        if (cached?.area !== area) {
          const [index, blocks] = await Promise.all([
            json<BlockIndex>(`${area}/index.json`, current.signal),
            json<Blocks>(`${area}/blocks.json.gz`, current.signal),
          ]);
          if (!current()) return;
          cached = { area, index, blocks };
        }
        const active = cached;
        activeBlock = block !== null && active.index.history.some((row) => row.block === block) ? block : null;
        const scope =
          activeBlock === null
            ? { kind: 'neighborhood' as const, region: area }
            : { kind: 'block' as const, region: area, block: activeBlock };
        if (activeBlock === null) {
          visibleIds = await matchingIds(scope, 'block');
          if (!current()) return;
          const blockHistory = group(active.index.history, (row) => String(row.block));
          kind = 'blocks';
          heading = 'Block';
          scopeRows = Array.from(blockHistory, ([id, history]) => ({
            id,
            history,
            label: `Block ${id}`,
            open: () => openBlock(Number(id)),
          }));
          shapes = {
            type: 'FeatureCollection',
            features: active.blocks.features.flatMap((feature) => {
              const id = String(feature.properties.block);
              if (visibleIds && !visibleIds.has(id)) return [];
              return [
                { ...feature, properties: { id, label: `Block ${id}`, value: value(blockHistory.get(id) ?? []) } },
              ];
            }),
          };
        } else {
          const requestedBlock = activeBlock;
          const matches = matchingIds(scope, 'lot');
          const loadParcels = async (): Promise<ParcelData> => {
            if (active.parcels?.block === requestedBlock) return active.parcels;
            const [lots, geometry] = await Promise.all([
              queryLots(area, requestedBlock, current.signal),
              loadLotShapes(area, [active.index.shapes[String(requestedBlock)]], current.signal),
            ]);
            return {
              block: requestedBlock,
              history: group(lots, (row) => row.bbl),
              byYear: group(lots, (row) => row.year),
              geometry,
            };
          };
          const [parcels, matchingLots] = await Promise.all([loadParcels(), matches]);
          if (!current()) return;
          active.parcels = parcels;
          nextGeometryContext = { area, parcels };
          visibleIds = matchingLots;
          const lotHistory = parcels.history;
          const shown = (parcels.byYear.get(year) ?? []).filter(
            (row) => !visibleIds || visibleIds.has(row.bbl) || row.bbl === lot,
          );
          const shownByVersion = new Map(shown.map((row) => [row.geometry_id, row]));
          kind = 'lots';
          heading = 'Tax lot';
          scopeRows = Array.from(lotHistory, ([id, history]) => ({
            id,
            history,
            label: id,
            open: () => selectFeature(id, year),
          }));
          shapes = {
            type: 'FeatureCollection',
            features: parcels.geometry.flatMap((feature) => {
              const item = shownByVersion.get(feature.properties.id);
              if (!item) return [];
              return [
                {
                  ...feature,
                  properties: {
                    id: item.bbl,
                    label: `BBL ${item.bbl}`,
                    value: value(lotHistory.get(item.bbl)!),
                  },
                },
              ];
            }),
          };
          let parentsUnavailable = false;
          if (isParent) {
            try {
              ({ parents, lineages, groupColors, footprints, links } = await loadBlockGraph(parcels));
            } catch (error) {
              if (!current()) return;
              console.warn(error);
              parentsUnavailable = true;
              parents = new Map();
            }
            if (!current()) return;
            const categories = new Set<string>();
            for (const { properties } of shapes.features) {
              properties.parent = parents.get(`${year}/${properties.id}`) ?? null;
              properties.lineage = lineages.get(`${year}/${properties.id}`) ?? null;
              if (properties.lineage !== null) categories.add(properties.lineage);
            }
            const domain = categories.size ? [...categories].sort() : ['No linked lot IDs'];
            parentColors = {
              type: 'categorical',
              colors: domain.map((id) => groupColors.get(id) ?? missingColor),
              domainSpec: { type: ColorMapDomainStrategy.USER, params: domain },
            };
          }
          scopeName = `Block ${activeBlock}`;
          if (lot) {
            scopeName = `BBL ${lot}`;
            if (!lotHistory.get(lot)?.some((row) => row.year === year)) {
              note = `This lot has no observation in ${year}.`;
            } else if (visibleIds && !visibleIds.has(lot)) {
              note = `The filters hide this lot in ${year}.`;
            }
          }
          if (parentsUnavailable) note = [note, 'Could not load lot lineages.'].filter(Boolean).join(' ');
          if (!shapes.features.length) note = [note, `No matching lot shapes for ${year}.`].filter(Boolean).join(' ');
        }
      } else {
        cached = null;
        const matchingNeighborhoods = await matchingIds(lotScope(borough, area, null), 'neighborhood');
        if (!current()) return;
        visibleIds = matchingNeighborhoods;
        if (matchingNeighborhoods) {
          shapes.features = shapes.features.filter(({ properties }) => matchingNeighborhoods.has(properties.id));
        }
      }

      await mapReady;
      if (!current()) return;
      if (isLotMeasure(metric) && kind !== 'lots') {
        view.set('metric', 'assessland', { history: 'replace' });
        return;
      }
      syncMeasureControls(kind === 'lots');
      const visibleRows = visibleIds ? scopeRows.filter((row) => visibleIds.has(row.id)) : scopeRows;
      const colorRows = kind === 'borough' ? visibleRows : scopeRows;
      const observations: number[] = [];
      for (const row of colorRows) {
        for (const target of years) {
          const value = atYear(row.history, target);
          if (value !== null && Number.isFinite(value)) observations.push(value);
        }
      }
      const scale = historyColorScale(levels, observations);
      const rowsById = new Map(visibleRows.map((row) => [row.id, row]));
      const selectedFeature = () => {
        const { focus, lot } = view.value;
        if (focus && rowsById.has(focus)) return focus;
        return kind === 'lots' && lot ? lot : kind === 'borough' ? area || null : null;
      };
      const outlineAreas =
        kind === 'blocks'
          ? [area]
          : kind === 'borough'
            ? visibleRows.map(({ id }) => id).filter((id) => regions.get(id)?.detail)
            : [];
      updateLotOutlines = () => void syncLotOutlines(view.value.showLots ? outlineAreas : [], year, histograms);
      const selectFeature = (
        id: string | null,
        target: number,
        source: 'matrix-feature' | 'map-feature' = 'matrix-feature',
      ) => {
        if (!current()) return;
        const previous = view.value;
        const selection = activeBlock !== null ? { lot: id, focus: null } : { focus: id };
        view.update(
          { ...selection, year: String(target), camera: id === null ? previous.camera : null },
          { ...nav, source },
        );
        if (view.value === previous) syncSelection(source === 'map-feature' ? 'after-click' : 'now');
      };
      selectTimeline = selectFeature;
      if (isParent || geometryContext?.parcels !== nextGeometryContext?.parcels) {
        trackedLinks = links;
      }
      hoverKey = null;
      syncSelection = (centering) => {
        if (!current()) return false;
        const id = selectedFeature();
        matrix?.setSelection(id);
        map?.pick(id);
        if (centering) map?.center(id, visibleMap(), centering === 'after-click');
        return true;
      };
      pickFeature = (id, gesture) => {
        if (!current()) return;
        const row = id === null ? undefined : rowsById.get(id);
        if (id !== null && !row) {
          syncSelection();
          return;
        }
        if (gesture === 'double-click' && row && kind !== 'lots') {
          map?.pick(id);
          row.open();
        } else {
          selectFeature(id, year, gesture === 'click' ? 'map-feature' : 'matrix-feature');
        }
      };
      historyDrawer.setTitle(`Trends · ${scopeName}`);
      results.hidden = false;
      matrix?.dispose();
      showBreadcrumb(activeBlock);
      detailNote.textContent = note;
      detailNote.hidden = !note;
      const groupsByLot = new Map<string, Set<string>>();
      for (const { lot, key } of footprints) {
        const lineage = lineages.get(key);
        if (!lineage) continue;
        const groups = groupsByLot.get(lot) ?? new Set();
        groups.add(lineage);
        groupsByLot.set(lot, groups);
      }
      const groupsFor = (id: string) => groupsByLot.get(id) ?? new Set([id]);
      matrix = renderMatrix(detail, visibleRows, {
        heading,
        viewport: historyDrawer.body,
        drawer: historyDrawer.element,
        additionalResizeTarget: element('trend'),
        controls,
        note: detailNote,
        years,
        year,
        selected: selectedFeature(),
        sortYear: Number(sort) || null,
        ascending: sort === '' || (sort !== 'name-desc' && ascending),
        value: (row, target) => atYear(row.history, target),
        parents,
        lineages,
        groupColors,
        baseline: baselineAt,
        format: (value) => format(value, metric, !levels),
        colorMap: scale.config,
        hover: trackHover,
        toggleSeries: (id) => {
          if (!current()) return;
          if (!isParent) {
            setSeriesPinned(id, !view.value.lines.includes(id));
            return;
          }
          const groups = groupsFor(id);
          const matching = view.value.lines.filter((pin) => [...groupsFor(pin)].some((key) => groups.has(key)));
          view.set(
            'lines',
            matching.length ? view.value.lines.filter((pin) => !matching.includes(pin)) : [...view.value.lines, id],
            { ...nav, source: 'series' },
          );
        },
        select: selectFeature,
        selectYear: (target) => {
          const id = selectedFeature();
          if (id) selectFeature(id, target);
          else view.set('year', String(target), nav);
        },
        sort: (target) =>
          target === null
            ? view.update({ sort: sort === '' ? 'name-desc' : '', ascending: false }, nav)
            : view.update(
                {
                  sort: String(target),
                  ascending: sort === String(target) && !ascending,
                },
                nav,
              ),
      });
      const trendMode =
        lineMode === 'value' ? 'Annual values' : `Change vs ${reference === 'previous' ? 'previous year' : reference}`;
      trendHeading.textContent = isParent ? 'Lineage timeline' : `${measures[metric].label} · ${trendMode}`;
      syncSeries = () => {
        const rows = view.value.lines.flatMap((id) => {
          const row = rowsById.get(id);
          return row ? [row] : [];
        });
        if (isParent) {
          const pinned = new Set(rows.flatMap(({ id }) => [...groupsFor(id)]));
          const groups = group(footprints, ({ key, lot }) => lineages.get(key) ?? lot);
          const series: Series<string>[] = [...pinned].flatMap((id) => {
            const members = groups.get(id);
            if (!members?.length) return [];
            const keys = new Set(members.map(({ key }) => key));
            return [
              {
                id,
                label: groupColors.has(id) ? lineageLabel(id) : id,
                color: groupColors.get(id) ?? '#65717e',
                values: members.map(({ year, lot }) => ({ timestamp: String(year), value: lot })),
                links: links.filter(({ from, to }) => keys.has(from) && keys.has(to)),
              },
            ];
          });
          matrix?.updateSeries(
            new Map(
              visibleRows.flatMap(({ id }) => {
                const key = [...groupsFor(id)].find((key) => pinned.has(key));
                return key ? [[id, groupColors.get(key) ?? '#65717e']] : [];
              }),
            ),
          );
          trend(series, years, metric, (id) =>
            view.set(
              'lines',
              view.value.lines.filter((pin) => !groupsFor(pin).has(id)),
              { ...nav, source: 'series' },
            ),
          );
          paintTracking();
          return;
        }
        const series = rows.map((row, index): Series => ({
          id: row.id,
          label: row.label,
          color: seriesColor(index),
          values: years.flatMap((target) => {
            const value = atYear(row.history, target, lineMode);
            return value === null ? [] : [{ timestamp: String(target), value }];
          }),
        }));
        matrix?.updateSeries(new Map(series.map((line) => [line.id, line.color])));
        trend(series, years, metric, (id) => setSeriesPinned(id, false));
      };
      syncSeries();
      geometryContext = nextGeometryContext;
      syncGeometry();
      showMap(
        `${kind}/${borough}/${area}/${activeBlock ?? ''}`,
        shapes,
        metric,
        year,
        baseline,
        scale,
        selectedFeature(),
        restoreCamera,
        centering,
        parentColors,
      );
      updateLotOutlines();
    } catch (error) {
      if (!current()) return;
      console.error(error);
      geometryContext = null;
      syncGeometry();
      matrix?.dispose();
      matrix = undefined;
      pickFeature = () => {};
      syncSelection = () => false;
      syncSeries = () => {};
      updateLotOutlines = () => {};
      void syncLotOutlines([], year, histograms);
      results.hidden = true;
      showBreadcrumb(block);
      status.hidden = false;
      status.textContent = error instanceof Error ? error.message : 'Could not load this analysis.';
      status.append(' ', button({ label: 'Retry', onClick: () => void refresh(restoreCamera, centering) }).element);
    } finally {
      if (current()) {
        historyLoading.textContent = '';
        results.removeAttribute('aria-busy');
      }
    }
  }

  view.onChange((next, previous, options) => {
    if (options.source === 'camera') return;
    if (view.same(next, { ...previous, showLots: next.showLots })) {
      updateLotOutlines();
      return;
    }
    syncLotFilterPlots();
    if (
      next.area !== previous.area ||
      next.block !== previous.block ||
      (next.lot !== previous.lot &&
        ![...geometryChart.querySelectorAll<SVGPathElement>('.parcel-footprint')].some(
          (node) =>
            node.dataset.lot === next.lot &&
            Number(node.dataset.start) <= Number(next.year) &&
            Number(next.year) <= Number(node.dataset.end),
        ))
    ) {
      geometryAnchor = null;
      geometryRequests.cancel();
      geometryPlot?.destroy();
      geometryPlot = undefined;
      syncGeometry(true);
    } else {
      paintGeometrySelection();
    }
    const centering =
      options.source === 'map-feature'
        ? 'after-click'
        : options.source === 'matrix-feature' || options.source === 'geometry-feature'
          ? 'now'
          : undefined;
    const previousWithSelection = { ...previous, focus: next.focus, camera: centering ? next.camera : previous.camera };
    if (
      view.same(next, previousWithSelection) &&
      syncSelection(centering ?? (options.source === 'url' && !next.camera ? 'now' : undefined))
    )
      return;
    if (view.same(next, { ...previous, lines: next.lines })) {
      syncSeries();
      return;
    }
    void refresh(options.source === 'url' || options.source === 'block-crumb', centering);
  });
  await refresh(true);
  root.inert = false;
  loading.hide();
  window.addEventListener('pagehide', (event) => {
    if (event.persisted) return;
    requests.cancel();
    outlineRequests.cancel();
    compactLayout.removeEventListener('change', onLayoutChange);
    shortLayout.removeEventListener('change', onChartHeightChange);
    matrix?.dispose();
    plotFilterPanel.dispose();
    outlineProgress.dispose();
    setShowLots.dispose();
    setBorough.dispose();
    placeBar.dispose();
    historyDrawer.dispose();
    filterDrawer.dispose();
    geometryLifetime.abort();
    geometryRequests.cancel();
    geometryPlot?.destroy();
    geometryPanel.dispose();
    unbind();
    window.removeEventListener('popstate', normalizeShareUrl);
    window.removeEventListener('hashchange', normalizeShareUrl);
    plot?.destroy();
    map?.destroy();
  });
}

window.addEventListener('pagehide', (event) => {
  if (!event.persisted) database.close();
});

void start().catch((error: unknown) => {
  database.close();
  console.error(error);
  loading.showError(error instanceof Error ? error.message : 'Could not open the New York City study.');
});
