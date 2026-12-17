import { AutkPlot, PlotEvent } from '@urban-toolkit/autk-plot';
import { button, iconButton } from '@urban-toolkit/autk-ui/dom';
import { scaleSymlog } from 'd3';
import { metrics, queryLotFrequency, queryLotScatter, type LotScope } from './data';
import {
  categoryFilterAttributes,
  defaultFilterExpression,
  histogramBins,
  plotFilterPredicate,
  isLotFilterAttribute,
  isNumericAttribute,
  numericFilterAttributes,
  writePlotFilters,
  type PlotFilters,
  type LotCondition,
  type LotFilterAttribute,
  type LotFilterRange,
  type NumericAttribute,
  type NumericRange,
  type ScatterRange,
} from './lot-filter-model';

type Scope = {
  borough: string;
  lots: LotScope;
  year: number;
};
type HistogramSettings = { kind: 'histogram'; attribute: LotFilterAttribute; range: LotFilterRange | null };
type ScatterSettings = { kind: 'scatter'; x: NumericAttribute; y: NumericAttribute; range: ScatterRange | null };
type CardSettings = HistogramSettings | ScatterSettings;
type Card = (
  (HistogramSettings & { clear: HTMLButtonElement }) | (ScatterSettings & { zoomControl: HTMLSpanElement })
) & {
  id: string;
  element: HTMLElement;
  chart: HTMLElement;
  status: HTMLElement;
  key?: string;
  request?: AbortController;
  plot?: AutkPlot;
};

const attributes = [
  ...numericFilterAttributes,
  ...(Object.keys(categoryFilterAttributes) as (keyof typeof categoryFilterAttributes)[]),
];
const attributeLabel = (attribute: LotFilterAttribute) =>
  isNumericAttribute(attribute) ? metrics[attribute].label : categoryFilterAttributes[attribute];
const number = new Intl.NumberFormat('en-US');
const compact = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 });

function scatterAxis(min: number, max: number, low: number | null, high: number | null) {
  const full: NumericRange = min === max ? [min === 0 ? 0 : min - 1, max + 1] : [min, max];
  const upper = high === null ? max : Math.ceil(Number(high));
  const focused: NumericRange = upper > min && max > 2 * upper ? [min, upper] : full;
  return { full, focused, constant: low === null ? 1 : Math.max(1, Number(low)) };
}

export function restoreHistogramBrush(plot: AutkPlot, chart: HTMLElement, positions: number[]) {
  const marks = chart.querySelectorAll<SVGRectElement>('rect.autkMark');
  const selection = plot.getFeatureIndex().idsAt(positions);
  const first = positions[0];
  const last = positions[positions.length - 1];
  if (marks[first] && marks[last] && positions.length === last - first + 1) {
    const left = marks[first].x.baseVal.value;
    const right = marks[last].x.baseVal.value + marks[last].width.baseVal.value;
    plot.setBrushExtent({ pixels: { x: [left, right] } }, { selection });
  } else {
    plot.setSelection(selection);
  }
}

export function lotFilterPlots(host: HTMLElement, onApply: (filters: PlotFilters) => void) {
  const cards: Card[] = [];
  let nextId = 1;
  let scope: Scope | null = null;
  let open = false;
  let appliedKey: string | null = null;
  const list = document.createElement('div');
  const toolbar = document.createElement('div');
  toolbar.className = 'lot-histogram-toolbar lot-filter-actions';
  const form = document.createElement('form');
  form.className = 'lot-histogram-expression';
  const expression = document.createElement('input');
  expression.className = 'autk-input';
  expression.type = 'text';
  expression.spellcheck = false;
  expression.addEventListener('input', () => {
    feedback.textContent = '';
  });
  const label = document.createElement('label');
  label.append('Boolean expression', expression);
  const feedback = document.createElement('p');
  feedback.className = 'description';
  feedback.setAttribute('role', 'status');
  const apply = button({ label: 'Apply', title: 'Apply plot filters', onClick: applyFilters }).element;
  function addPlot(label: string, settings: CardSettings) {
    return button({
      label,
      onClick: () => {
        const card = addCard(`F${nextId++}`, settings);
        renderCards();
        card.element.querySelector('select')?.focus();
      },
    }).element;
  }
  const add = addPlot('+ histogram', { kind: 'histogram', attribute: 'lotarea', range: null });
  toolbar.append(add, addPlot('+ scatterplot', { kind: 'scatter', x: 'lotarea', y: 'assesstot', range: null }), apply);
  form.append(label, feedback);
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    applyFilters();
  });
  host.append(toolbar, list, form);

  function conditions(): LotCondition[] {
    return cards.flatMap((card): LotCondition[] => {
      if (!card.range) return [];
      return card.kind === 'scatter'
        ? [{ id: card.id, kind: 'scatter', x: card.x, y: card.y, range: card.range }]
        : [{ id: card.id, attribute: card.attribute, range: card.range }];
    });
  }

  function updateForm() {
    expression.placeholder = defaultFilterExpression(conditions()) || 'F1 AND F2';
    form.hidden = !cards.length && appliedKey === null;
    apply.disabled = form.hidden;
  }

  function applyFilters() {
    const selected = conditions();
    const filters = { conditions: selected, expression: selected.length ? expression.value.trim() : '' };
    try {
      plotFilterPredicate(filters);
    } catch (error) {
      feedback.textContent = (error as Error).message;
      expression.focus();
      return;
    }
    appliedKey = writePlotFilters(filters);
    onApply(filters);
    updateForm();
    feedback.textContent = selected.length ? 'Plot filters applied.' : 'Plot filters cleared.';
  }

  const rangeLabel = (range: NumericRange) => `${number.format(range[0])}–${number.format(range[1])}`;

  function updateRange(card: Card) {
    if (card.kind === 'histogram') {
      const range = card.range;
      card.clear.disabled = range === null;
      card.status.textContent = !range
        ? 'Drag across bars to select a range.'
        : typeof range[0] === 'number'
          ? rangeLabel(range as NumericRange)
          : range.join(', ');
    }
    feedback.textContent = '';
    updateForm();
  }

  function disposeCard(card: Card) {
    card.request?.abort();
    card.plot?.destroy();
    card.request = undefined;
    card.plot = undefined;
  }

  function attributeSelect(keys: readonly LotFilterAttribute[], selected: LotFilterAttribute, label: string) {
    const select = document.createElement('select');
    select.className = 'autk-select';
    select.setAttribute('aria-label', label);
    for (const key of keys) select.add(new Option(attributeLabel(key), key, false, selected === key));
    return select;
  }

  function addCard(id: string, settings: CardSettings) {
    const element = document.createElement('section');
    element.className = `lot-filter-plot lot-${settings.kind}`;
    const header = document.createElement('div');
    header.className = 'lot-histogram-toolbar';
    const chart = document.createElement('div');
    chart.className = 'lot-histogram-chart';
    const status = document.createElement('p');
    status.className = 'lot-filter-range description';
    const cardElements = { id, element, chart, status };
    const card: Card =
      settings.kind === 'scatter'
        ? { ...settings, ...cardElements, zoomControl: document.createElement('span') }
        : {
            ...settings,
            ...cardElements,
            clear: button({
              label: 'Clear range',
              onClick: () => {
                card.plot?.setBrushExtent(null);
                card.range = null;
                updateRange(card);
              },
            }).element,
          };
    const remove = button({
      label: 'Remove',
      title: `Remove ${id}`,
      onClick: () => {
        disposeCard(card);
        const index = cards.indexOf(card);
        cards.splice(index, 1);
        element.remove();
        feedback.textContent = '';
        updateForm();
        (cards[index]?.element.querySelector('select') ?? add).focus();
      },
    }).element;
    remove.setAttribute('aria-label', `Remove ${id}`);
    element.append(header);
    if (card.kind === 'scatter') {
      const title = document.createElement('strong');
      title.textContent = `${id} · Scatter plot`;
      card.zoomControl.hidden = true;
      header.append(title, card.zoomControl);
      const axes = document.createElement('div');
      axes.className = 'lot-scatter-axes';
      for (const axis of ['x', 'y'] as const) {
        const label = document.createElement('label');
        const select = attributeSelect(numericFilterAttributes, card[axis], `${id} ${axis.toUpperCase()} attribute`);
        label.append(axis.toUpperCase(), select);
        select.addEventListener('change', () => {
          if (!isNumericAttribute(select.value)) return;
          card[axis] = select.value;
          card.range = null;
          updateRange(card);
          renderCards();
        });
        axes.append(label);
      }
      status.hidden = true;
      element.append(axes, status, chart);
    } else {
      const label = document.createElement('label');
      const select = attributeSelect(attributes, card.attribute, `${id} attribute`);
      label.append(id, select);
      select.addEventListener('change', () => {
        if (!isLotFilterAttribute(select.value)) return;
        card.attribute = select.value;
        card.range = null;
        updateRange(card);
        renderCards();
      });
      header.append(label);
      element.append(chart, status, card.clear);
    }
    header.append(remove);
    cards.push(card);
    list.append(element);
    updateRange(card);
    return card;
  }

  async function drawHistogram(card: Extract<Card, { kind: 'histogram' }>, scope: Scope, signal: AbortSignal) {
    const { attribute } = card;
    const frequencies = await queryLotFrequency(scope.lots, scope.year, attribute, signal);
    if (signal.aborted) return;
    const bins = histogramBins(attribute, frequencies);
    if (!bins.length) {
      card.status.textContent = 'No lot values for this attribute and year.';
      return;
    }
    const categorical = !isNumericAttribute(attribute);
    const plot = new AutkPlot(card.chart, {
      type: 'barchart',
      collection: {
        type: 'FeatureCollection',
        features: bins.map(({ count }, index) => ({
          type: 'Feature',
          geometry: null,
          properties: { bin: String(index), count },
        })),
      },
      attributes: { axis: ['bin', 'count'] },
      labels: { axis: [categorical ? '' : 'Log-spaced ranges', 'Lots'], title: ' ' },
      style: { barPadding: categorical ? 0.16 : 0.04 },
      ticks: {
        x: {
          label: (key) => {
            const bin = bins[Number(key)];
            if (categorical) return bin.label;
            if (bin.tail === 'lower') return `<${compact.format(Number(bin.range[1]) + 1)}`;
            if (bin.tail === 'upper') return `>${compact.format(Number(bin.range[0]) - 1)}`;
            return compact.format(Number(bin.range[0]));
          },
        },
        y: { format: '~s' },
      },
      margins: { left: 48, right: 15, top: 6, bottom: 32 },
      width: categorical && bins.length > 10 ? Math.max(card.chart.clientWidth, bins.length * 33) : 'auto',
      height: 160,
      events: [PlotEvent.BRUSH_X],
      preserveBrushOnResize: true,
    });
    card.plot = plot;
    if (card.range) {
      const range = card.range;
      const positions = bins.flatMap((bin, i) => {
        const contains = categorical
          ? (range as readonly string[]).includes(String(bin.range[0]))
          : Number(bin.range[0]) <= Number(range[1]) && Number(bin.range[1]) >= Number(range[0]);
        return contains ? [i] : [];
      });
      restoreHistogramBrush(plot, card.chart, positions);
    }
    updateRange(card);
    plot.events.on(PlotEvent.BRUSH_X, ({ extent, source, phase }) => {
      if (phase !== 'end' || source !== 'pointer') return;
      const x = extent?.data?.x;
      const selected = x?.kind === 'categorical' ? x.keys.map(Number).sort((a, b) => a - b) : [];
      if (!selected.length) card.range = null;
      else if (categorical) card.range = selected.map((i) => String(bins[i].range[0]));
      else card.range = [Number(bins[selected[0]].range[0]), Number(bins[selected[selected.length - 1]].range[1])];
      updateRange(card);
    });
  }

  async function drawScatter(card: Extract<Card, { kind: 'scatter' }>, scope: Scope, signal: AbortSignal) {
    const rows = await queryLotScatter(scope.lots, scope.year, card.x, card.y, signal);
    if (signal.aborted) return;
    if (!rows.length) {
      card.status.textContent = 'No lots have values for both axes in this year.';
      return;
    }

    const { xmin, xmax, xLow, xHigh, ymin, ymax, yLow, yHigh } = rows[0];
    const xAxis = scatterAxis(Number(xmin), Number(xmax), xLow, xHigh);
    const yAxis = scatterAxis(Number(ymin), Number(ymax), yLow, yHigh);
    const canFocus = xAxis.focused !== xAxis.full || yAxis.focused !== yAxis.full;
    let fullRange = !!card.range && (card.range.x[1] > xAxis.focused[1] || card.range.y[1] > yAxis.focused[1]);
    const ns = 'http://www.w3.org/2000/svg';
    const icon = document.createElementNS(ns, 'svg');
    icon.setAttribute('viewBox', '0 0 24 24');
    const path = document.createElementNS(ns, 'path');
    icon.append(path);
    const toggle = iconButton({
      label: 'Show full range',
      className: 'lot-scatter-zoom',
      icon,
      onClick: () => {
        fullRange = !fullRange;
        render();
      },
    }).element;
    if (canFocus) {
      card.zoomControl.replaceChildren(toggle);
      card.zoomControl.hidden = false;
    }
    card.status.hidden = true;
    render();

    function render() {
      card.plot?.destroy();
      card.chart.replaceChildren();
      const xDomain = fullRange ? xAxis.full : xAxis.focused;
      const yDomain = fullRange ? yAxis.full : yAxis.focused;
      const points = rows.filter(({ x, y }) => Number(x) <= xDomain[1] && Number(y) <= yDomain[1]);
      const plot = new AutkPlot(card.chart, {
        type: 'scatterplot',
        collection: {
          type: 'FeatureCollection',
          features: points.map(({ x, y }) => ({
            type: 'Feature',
            geometry: null,
            properties: { x: Number(x), y: Number(y) },
          })),
        },
        attributes: { axis: ['x', 'y'] },
        labels: { axis: [attributeLabel(card.x), attributeLabel(card.y)], title: ' ' },
        width: 'auto',
        height: 200,
        margins: { left: 48, right: 15, top: 8, bottom: 40 },
        style: { radius: points.length > 1000 ? 2 : 3 },
        scales: {
          x: { domain: xDomain, symlogConstant: xAxis.constant },
          y: { domain: yDomain, symlogConstant: yAxis.constant },
        },
        events: [PlotEvent.BRUSH],
        preserveBrushOnResize: true,
      });
      card.plot = plot;
      const label = fullRange ? 'Focus on typical values' : 'Show full range';
      toggle.title = label;
      toggle.setAttribute('aria-label', label);
      const magnifier = 'M18 10a8 8 0 1 1-16 0 8 8 0 0 1 16 0ZM15.7 15.7 22 22M6.5 10h7';
      path.setAttribute('d', fullRange ? `${magnifier}M10 6.5v7` : magnifier);

      const range = card.range;
      if (
        range &&
        range.x[0] <= xDomain[1] &&
        range.x[1] >= xDomain[0] &&
        range.y[0] <= yDomain[1] &&
        range.y[1] >= yDomain[0]
      ) {
        const xPosition = scaleSymlog(xDomain, [0, 1]).constant(xAxis.constant);
        const yPosition = scaleSymlog(yDomain, [1, 0]).constant(yAxis.constant);
        plot.setBrushExtent({
          pixels: {},
          normalized: {
            x: [xPosition(range.x[0]), xPosition(range.x[1])],
            y: [yPosition(range.y[1]), yPosition(range.y[0])],
          },
        });
      }
      updateRange(card);
      plot.events.on(PlotEvent.BRUSH, ({ extent, source, phase }) => {
        if (phase !== 'end' || source !== 'pointer') return;
        const x = extent?.data?.x;
        const y = extent?.data?.y;
        const px = extent?.normalized?.x;
        const py = extent?.normalized?.y;
        card.range =
          x?.kind === 'numeric' && y?.kind === 'numeric' && px && py
            ? {
                x: [px[0] === 0 ? xDomain[0] : x.range[0], px[1] === 1 ? xDomain[1] : x.range[1]],
                y: [py[1] === 1 ? yDomain[0] : y.range[0], py[0] === 0 ? yDomain[1] : y.range[1]],
              }
            : null;
        updateRange(card);
      });
    }
  }

  async function load(card: Card, scope: Scope, key: string) {
    disposeCard(card);
    card.key = key;
    const request = new AbortController();
    card.request = request;
    card.chart.replaceChildren();
    if (card.kind === 'scatter') {
      card.zoomControl.hidden = true;
      card.zoomControl.replaceChildren();
    }
    card.status.hidden = false;
    card.status.textContent = card.kind === 'scatter' ? 'Loading scatter plot…' : 'Loading histogram…';
    try {
      if (card.kind === 'scatter') await drawScatter(card, scope, request.signal);
      else await drawHistogram(card, scope, request.signal);
    } catch (error) {
      if (request.signal.aborted) return;
      card.status.textContent = error instanceof Error ? error.message : 'Could not load this plot.';
      card.status.append(' ', button({ label: 'Retry', onClick: () => void load(card, scope, key) }).element);
    }
  }

  function renderCards() {
    updateForm();
    if (!scope || !open) return;
    for (const card of cards) {
      const key = JSON.stringify([scope, card.kind, card.kind === 'scatter' ? [card.x, card.y] : card.attribute]);
      if (card.key !== key) void load(card, scope, key);
    }
  }

  return {
    sync(nextScope: Scope | null, applied: PlotFilters, visible: boolean) {
      const key = writePlotFilters(applied);
      const changedBorough = scope?.borough !== nextScope?.borough;
      scope = nextScope;
      open = visible;
      host.hidden = !scope;
      if (changedBorough || key !== appliedKey) {
        for (const card of cards.splice(0)) disposeCard(card);
        list.replaceChildren();
        expression.value = applied.expression;
        appliedKey = key;
        nextId = 1;
        for (const condition of applied.conditions) {
          const { id } = condition;
          if (condition.kind === 'scatter') {
            addCard(id, { kind: 'scatter', x: condition.x, y: condition.y, range: condition.range });
          } else {
            addCard(id, { kind: 'histogram', attribute: condition.attribute, range: condition.range });
          }
          nextId = Math.max(nextId, Number(id.slice(1)) + 1);
        }
      }
      renderCards();
    },
    dispose() {
      for (const card of cards) disposeCard(card);
    },
  };
}
