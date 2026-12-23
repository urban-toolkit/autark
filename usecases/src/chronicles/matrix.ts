import { ensureAutkIds, type ColorHEX, type ColorMapConfig } from '@urban-toolkit/autk-core';
import { AutkPlot, PlotEvent } from '@urban-toolkit/autk-plot';
import { button } from '@urban-toolkit/autk-ui/dom';
import type { Summary } from './data';
import { lineageLabel } from './parcel-history';
import { matrixHeaderHeight, matrixPlotName, matrixTransformName, registerMatrixPlot } from './matrix-plot';

export type HistoryRow = { id: string; label: string; history: Summary[]; open: () => void };
type MatrixOptions = {
  heading: string;
  viewport: HTMLElement;
  drawer?: HTMLElement;
  controls: HTMLElement;
  note: HTMLElement;
  years: number[];
  year: number;
  selected: string | null;
  sortYear: number | null;
  ascending: boolean;
  value: (row: HistoryRow, year: number) => number | null;
  baseline: (year: number) => number | null;
  format: (value: number | null) => string;
  colorMap: ColorMapConfig;
  parents?: ReadonlyMap<string, string>;
  lineages: ReadonlyMap<string, string>;
  groupColors: ReadonlyMap<string, ColorHEX>;
  toggleSeries: (id: string) => void;
  additionalResizeTarget: HTMLElement;
  hover: (id: string | null, year?: number) => void;
  select: (row: string, year: number) => void;
  selectYear: (year: number) => void;
  sort: (year: number | null) => void;
};

export function renderMatrix(host: HTMLElement, rows: HistoryRow[], options: MatrixOptions) {
  const heading = document.createElement('h3');
  heading.textContent = options.parents ? 'Lot lineage matrix' : `${options.heading} matrix`;
  heading.tabIndex = -1;
  heading.id = 'matrix-heading';
  if (!rows.length) {
    const focused = host.contains(document.activeElement);
    const empty = document.createElement('p');
    empty.className = 'description';
    empty.textContent = 'No matching locations.';
    host.replaceChildren(heading, empty);
    if (focused) heading.focus({ preventScroll: true });
    return {
      dispose() {},
      updateSeries(_colors: ReadonlyMap<string, string>) {},
      setHover(_id: string | null) {},
      setSelection(_id: string | null) {},
    };
  }

  registerMatrixPlot();
  const collection = {
    type: 'FeatureCollection' as const,
    features: rows.map((row) => ({
      type: 'Feature' as const,
      geometry: null,
      properties: {
        location: row.id,
        label: row.label,
        values: options.years.map((year) => options.value(row, year)),
        observed: options.parents && options.years.map((year) => row.history.some((item) => item.year === year)),
        lineages: options.parents && options.years.map((year) => options.lineages.get(`${year}/${row.id}`) ?? null),
      },
    })),
  };
  const sessions = new Map(ensureAutkIds(collection).features.map(f => [f.properties.location, f.autkId]));
  const indices = new Map(rows.map((row, index) => [row.id, index]));
  const frame = document.createElement('div');
  frame.className = 'matrix-frame';
  const plotHost = document.createElement('div');
  plotHost.className = 'matrix';
  frame.append(plotHost);

  const tooltip = document.createElement('div');
  tooltip.className = 'matrix-tooltip';
  tooltip.setAttribute('role', 'tooltip');
  tooltip.hidden = true;
  document.body.append(tooltip);
  const events = new AbortController();
  let seriesColors: ReadonlyMap<string, string> = new Map();
  let selected = options.selected;
  let hovered: string | null = null;
  let hoverYear = options.year;
  let nameHovered: string | null = null;
  let page = 0;
  let pageSize = 1;
  let plotWidth = 0;
  let plotHeight = 0;
  let plot: AutkPlot | undefined;

  const pagination = document.createElement('div');
  pagination.className = 'pagination';
  const pageField = document.createElement('div');
  pageField.className = 'pagination-page';
  const pageInput = document.createElement('input');
  pageInput.className = 'autk-input';
  pageInput.type = 'number';
  pageInput.inputMode = 'numeric';
  pageInput.min = '1';
  pageInput.setAttribute('aria-describedby', 'matrix-page-count');
  const pageLabel = document.createElement('label');
  pageLabel.append('Page', pageInput);
  const pageCount = document.createElement('span');
  pageCount.id = 'matrix-page-count';
  const pageStatus = document.createElement('span');
  pageStatus.className = 'pagination-status';
  pageStatus.setAttribute('role', 'status');
  pageField.append(pageLabel, pageCount);
  const previousPage = button({ label: 'Previous', onClick: () => changePage(-1) }).element;
  const nextPage = button({ label: 'Next', onClick: () => changePage(1) }).element;
  pagination.append(previousPage, pageField, nextPage, pageStatus);
  const totalPages = () => Math.ceil(rows.length / pageSize);

  function describe(id: string, year: number, value: number | null) {
    const row = rows[indices.get(id)!];
    if (options.parents) {
      const parent = options.parents.get(`${year}/${id}`);
      const description = parent
        ? `Parent BBL ${parent}`
        : row.history.some((item) => item.year === year)
          ? 'No inferred parent'
          : 'No lot record';
      const lineage = options.lineages.get(`${year}/${id}`);
      return `${row.label} · ${year} · ${description}${lineage ? ` · ${lineageLabel(lineage)}` : ''}`;
    }
    const base = options.baseline(year);
    const period = base === null ? String(year) : base === year ? `${year} reference` : `${year} vs ${base}`;
    return `${row.label} · ${period} · ${value === null ? 'No value' : options.format(value)}`;
  }

  function hideTip() {
    if (!tooltip.hidden) options.hover(null);
    tooltip.hidden = true;
  }

  function showTip(cell: Element, id: string) {
    options.hover(id, Number(cell.getAttribute('data-observation')?.split('/')[0]));
    tooltip.textContent = cell.getAttribute('aria-label');
    tooltip.hidden = false;
    const box = cell.getBoundingClientRect();
    const left = Math.max(8, Math.min(box.left, document.documentElement.clientWidth - tooltip.offsetWidth - 8));
    const top = box.top - tooltip.offsetHeight - 6;
    tooltip.style.left = `${left}px`;
    tooltip.style.top = `${top >= 8 ? top : box.bottom + 6}px`;
  }

  const cellKey = (id: string, year: number) => `cell:${id}:${year}`;
  const matrixCell = (key: string) =>
    plotHost.querySelector<SVGRectElement>(`.autkMark[data-matrix-key="${CSS.escape(key)}"]`);
  const featureIds = (id: string | null) => {
    const sessionId = id === null ? undefined : sessions.get(id);
    return sessionId === undefined ? [] : [sessionId];
  };

  function updateSeries(colors: ReadonlyMap<string, string>) {
    seriesColors = colors;
    for (const dot of plotHost.querySelectorAll<HTMLButtonElement>('[data-series]')) {
      const color = colors.get(dot.dataset.series!);
      dot.setAttribute('aria-pressed', String(Boolean(color)));
      dot.style.setProperty('--series-dot', color ?? '#aeb8c2');
    }
  }

  function paintSelection() {
    plot?.setSelection(featureIds(selected));
    for (const row of plotHost.querySelectorAll<HTMLElement>('[data-row]')) {
      row.dataset.selected = String(row.dataset.row === selected);
    }
    const selectedKey = selected ? cellKey(selected, options.year) : null;
    for (const cell of plotHost.querySelectorAll<SVGRectElement>('.autkMark.heat-cell')) {
      cell.setAttribute('aria-pressed', String(cell.dataset.matrixKey === selectedKey));
    }
  }

  function paintHover() {
    const id = nameHovered ?? hovered;
    plot?.setHover(options.parents ? [] : featureIds(id));
    for (const row of plotHost.querySelectorAll<HTMLElement>('[data-row]')) {
      row.toggleAttribute('data-hovered', row.dataset.row === id && hoverYear === options.year);
    }
  }

  function setNameHover(id: string | null) {
    if (id === nameHovered) return;
    nameHovered = id;
    if (id !== null) hideTip();
    options.hover(id);
    paintHover();
  }

  function clearPointerHover() {
    hideTip();
    setNameHover(null);
  }

  function updatePagination(next: number) {
    page = next;
    const total = totalPages();
    pageInput.value = String(page + 1);
    pageInput.max = String(total);
    pageCount.textContent = `of ${total}`;
    pageStatus.textContent = `Page ${page + 1} of ${total}. Rows ${page * pageSize + 1}–${Math.min((page + 1) * pageSize, rows.length)} of ${rows.length}.`;
    previousPage.disabled = page === 0;
    nextPage.disabled = page + 1 === total;
    pagination.hidden = total <= 1;
  }

  function drawPage(anchor?: string) {
    if (!plotWidth || !plotHeight) return;
    const active = document.activeElement as HTMLElement | SVGElement | null;
    const focusKey = plotHost.contains(active) ? active?.dataset.matrixKey : undefined;
    clearPointerHover();
    plot?.destroy();
    plot = new AutkPlot(plotHost, {
      type: 'registered',
      plot: matrixPlotName,
      collection,
      attributes: { axis: ['@transform'], color: '@transform' },
      style: { colorMap: options.colorMap },
      width: plotWidth,
      height: plotHeight,
      margins: { left: 0, right: 0, top: 0, bottom: 0 },
      events: [PlotEvent.CLICK, PlotEvent.HOVER],
      transform: {
        preset: 'registered',
        name: matrixTransformName,
        options: {
          years: options.years,
          year: options.year,
          sortYear: options.sortYear,
          colorByLineage: Boolean(options.parents),
          groupColors: options.groupColors,
          ascending: options.ascending,
          page,
          pageSize,
          anchor,
          controls: {
            heading: options.heading,
            sort: options.sort,
            selectYear: options.selectYear,
            toggleSeries: options.toggleSeries,
            open: (id: string) => rows[indices.get(id)!].open(),
            hoverName: setNameHover,
            describe,
            setPage: updatePagination,
          },
        },
      },
    });
    plot.events.on(PlotEvent.CLICK, ({ datum }) => {
      if (datum) options.select(String(datum.y), Number(datum.x));
      else paintSelection();
    });
    plot.events.on(PlotEvent.HOVER, ({ datum }) => {
      if (!datum) {
        hideTip();
        return;
      }
      const cell = matrixCell(cellKey(String(datum.y), Number(datum.x)));
      if (cell) showTip(cell, String(datum.y));
    });
    updateSeries(seriesColors);
    paintSelection();
    paintHover();
    restoreFocus(focusKey);
  }

  function restoreFocus(key: string | undefined) {
    if (!key) return;
    const control = plotHost.querySelector<HTMLElement | SVGElement>(`[data-matrix-key="${CSS.escape(key)}"]`);
    (control ?? heading).focus({ preventScroll: true });
  }

  function setSelection(id: string | null) {
    selected = id;
    if (id !== null && indices.has(id) && !matrixCell(cellKey(id, options.year))) drawPage(id);
    else paintSelection();
  }

  function goToPage(index: number) {
    const next = Math.max(0, Math.min(index, totalPages() - 1));
    if (next === page) pageInput.value = String(page + 1);
    else {
      page = next;
      drawPage();
    }
  }

  function commitPage() {
    const number = pageInput.valueAsNumber;
    goToPage(Number.isInteger(number) ? number - 1 : page);
  }

  function changePage(offset: number) {
    goToPage(page + offset);
    const requested = offset < 0 ? previousPage : nextPage;
    (requested.disabled ? (offset < 0 ? nextPage : previousPage) : requested).focus();
  }

  pageInput.addEventListener('change', commitPage, { signal: events.signal });
  pageInput.addEventListener(
    'keydown',
    (event) => {
      if (event.key !== 'Enter') return;
      event.preventDefault();
      commitPage();
    },
    { signal: events.signal },
  );
  plotHost.addEventListener(
    'keydown',
    (event) => {
      const cell = event.target as Element;
      if (!cell.classList.contains('heat-cell') || (event.key !== 'Enter' && event.key !== ' ')) return;
      event.preventDefault();
      cell.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    },
    { signal: events.signal },
  );
  plotHost.addEventListener(
    'focusin',
    (event) => {
      const cell = event.target as SVGElement;
      if (!cell.classList.contains('heat-cell')) return;
      const id = cell.dataset.location;
      if (id) showTip(cell, id);
    },
    { signal: events.signal },
  );
  plotHost.addEventListener(
    'focusout',
    (event) => {
      if ((event.target as Element).classList.contains('heat-cell')) hideTip();
    },
    { signal: events.signal },
  );
  options.viewport.addEventListener('scroll', clearPointerHover, { passive: true, signal: events.signal });

  function fitPage() {
    const { drawer, viewport } = options;
    const width = plotHost.clientWidth;
    if (width < 64 || !viewport.clientHeight) return;
    const top = frame.getBoundingClientRect().top - viewport.getBoundingClientRect().top + viewport.scrollTop;
    const drawerLimit = drawer ? parseFloat(getComputedStyle(drawer).maxHeight) : NaN;
    // The drawer follows the content height, so use its cap to size the page.
    const viewportLimit =
      drawer && Number.isFinite(drawerLimit)
        ? drawerLimit - (drawer.offsetHeight - viewport.offsetHeight)
        : viewport.clientHeight;
    const bodyHeight = viewportLimit - top - options.note.offsetHeight - matrixHeaderHeight - 16;
    const rowHeight = 22;
    const pagerHeight = 37;
    const nextSize =
      rows.length <= 15 && bodyHeight >= rows.length * rowHeight
        ? rows.length
        : Math.min(15, Math.max(1, Math.floor((bodyHeight - pagerHeight) / rowHeight)));
    const height = matrixHeaderHeight + nextSize * rowHeight;
    if (nextSize === pageSize && width === plotWidth && height === plotHeight) return;
    const first = plotHost.querySelector<HTMLElement>('[data-row]')?.dataset.row;
    const anchor = selected && (!plot || matrixCell(cellKey(selected, options.year))) ? selected : first;
    pageSize = nextSize;
    plotWidth = width;
    plotHeight = height;
    drawPage(anchor);
  }

  const previousKey = (document.activeElement as HTMLElement | SVGElement | null)?.dataset.matrixKey;
  host.replaceChildren(heading, frame, pagination);
  fitPage();
  restoreFocus(previousKey);
  const resize = new ResizeObserver(fitPage);
  for (const target of [options.viewport, options.controls, options.additionalResizeTarget, options.note]) {
    resize.observe(target);
  }
  if (options.drawer?.parentElement) resize.observe(options.drawer.parentElement);

  return {
    updateSeries,
    setSelection,
    setHover(id: string | null, year = options.year) {
      if (id === hovered && year === hoverYear) return;
      hovered = id;
      hoverYear = year;
      paintHover();
    },
    dispose() {
      clearPointerHover();
      resize.disconnect();
      events.abort();
      plot?.destroy();
      tooltip.remove();
    },
  };
}
