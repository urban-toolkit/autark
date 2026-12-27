// Wires the page's buttons and fields to the state.
import { MapEvent } from '@urban-toolkit/autk-map';
import { PICK_LAYER } from './config';
import { fromInput, type WorkspaceState } from './state';
import type { createTimecard } from './timecard';
import type { createSelection } from './selection';
import type { createPanels } from './panels';
import { ATTRS, SCATTER_AXES } from './sql';
import type { createEngine } from './engine';
import type { createComparison } from './multiples';

const plotAxes = {
  '#measure': 'measure',
  '#attr': 'histogramAttr',
  '#scatter-x': 'scatterX',
  '#scatter-y': 'scatterY',
} as const;

export function createWiring(
  state: WorkspaceState,
  { setWindow, shiftWindow }: ReturnType<typeof createTimecard>,
  { clearQueries, duplicateQuery, removeQuery, toggleHood, undo }: ReturnType<typeof createSelection>,
  { render }: ReturnType<typeof createPanels>,
  { exportCsv }: ReturnType<typeof createEngine>,
  { closeComparison }: ReturnType<typeof createComparison>,
  saveState: () => void,
) {
  const { $, S, root, hooks, queries, setStatus } = state;
  function syncPlotControls() {
    for (const [selector, field] of Object.entries(plotAxes)) $<HTMLSelectElement>(selector).value = S[field];
  }

  function wireControls(closeDrawer: () => boolean, signal: AbortSignal) {
    S.map.events.on(MapEvent.CLICK, ({ kind, selection, layerId }) => {
        if (kind !== 'feature') return;
      if (layerId !== PICK_LAYER || selection.length === 0) return;
      // The map keeps its own flat-color highlight; drop it, the query layers show the choice.
      S.map.setSelection(PICK_LAYER, []);
      const code = state.hoodCodes.get(selection[selection.length - 1]);
      if (code !== undefined) toggleHood(code);
    });
    S.map.events.on(MapEvent.HOVER, ({ kind, layerId, selection }) => {
        if (kind !== 'feature') return;
      if (layerId === PICK_LAYER) S.map.canvas.classList.toggle('neighborhood-hover', selection.length > 0);
    });
    $('#queries').addEventListener('click', e => {
      const target = e.target as HTMLElement;
      const row = target.closest<HTMLElement>('.query');
      const query = queries.find(candidate => candidate.id === Number(row?.dataset.id));
      if (!query) return;
      if (target.closest('[data-remove]')) {
        removeQuery(query);
        return;
      }
      if (target.closest('[data-duplicate]')) {
        const copy = duplicateQuery(query);
        render();
        $<HTMLButtonElement>(`.query[data-id="${copy.id}"] .name`).focus();
        return;
      }
      const end = target.closest<HTMLButtonElement>('[data-match-end]')?.dataset.matchEnd;
      if (end === 'pickup' || end === 'dropoff') {
        if (!query.sel.places.length || query.role === end) return;
        query.role = query.role === 'both' ? (end === 'pickup' ? 'dropoff' : 'pickup') : 'both';
        void hooks.refresh();
        return;
      }
      S.activeId = query.id;
      render();
      saveState();
    });
    $('#clear-queries').addEventListener('click', clearQueries);
    document.addEventListener('keydown', e => { if (e.key === 'Shift') S.shiftDown = true; }, { signal });
    document.addEventListener('keyup', e => { if (e.key === 'Shift') S.shiftDown = false; }, { signal });
    window.addEventListener('blur', () => { S.shiftDown = false; }, { signal });
    document.addEventListener('keydown', e => {
      if (!root.contains(document.activeElement) || e.defaultPrevented || e.target instanceof Element && e.target.closest('input, textarea, select, [contenteditable]')) return;
      if (e.key === 'Escape') {
        if (S.split !== 'off') { closeComparison(); return; }
        // Drawing tools handle unfinished shapes before the app handles Escape.
        if (S.map.selectionTool !== 'none') { S.map.setSelectionTool('none'); return; }
        if (closeDrawer()) return;
        clearQueries();
      } else if ((e.key === 'z' || e.key === 'Z') && (e.metaKey || e.ctrlKey) && !(e.target instanceof HTMLInputElement)) {
        e.preventDefault(); undo();
      }
    }, { signal });

    $<HTMLInputElement>('#t-start').addEventListener('change', e => setWindow(fromInput((e.target as HTMLInputElement).value), S.time.win.end));
    $<HTMLInputElement>('#t-end').addEventListener('change', e => setWindow(S.time.win.start, fromInput((e.target as HTMLInputElement).value)));
    $('#t-prev').addEventListener('click', () => shiftWindow(-1));
    $('#t-next').addEventListener('click', () => shiftWindow(1));
    $<HTMLSelectElement>('#t-step').addEventListener('change', e => { S.stepSeconds = Number((e.target as HTMLSelectElement).value); });
    $('#t-all').addEventListener('click', () => setWindow(S.domain[0], S.domain[1]));

    const attributes = Object.entries(ATTRS).map(([key, attr]) => [key, attr.label]);
    const scatterAxes = Object.entries(SCATTER_AXES).map(([key, axis]) => [key, axis.label]);
    const measures = [['count', 'Trips per hour'], ...attributes.map(([key, label]) => [key, `Mean ${label.charAt(0).toLowerCase() + label.slice(1)}`])];
    for (const [selector, field] of Object.entries(plotAxes)) {
      const control = $<HTMLSelectElement>(selector);
      const values = field === 'measure' ? measures : field === 'histogramAttr' ? attributes : scatterAxes;
      control.replaceChildren(...values.map(([key, label]) => new Option(label, key)));
      control.addEventListener('change', () => {
        S[field] = control.value;
        if (field === 'histogramAttr') S.histogramBrush = null;
        if (field === 'scatterX' || field === 'scatterY') S.brush = null;
        void hooks.refresh();
      });
    }
    syncPlotControls();

    $('#export-csv').addEventListener('click', async () => {
      setStatus('Exporting...');
      try {
        const { text, rows, truncated } = await exportCsv(id => S.hoodNames[id - 1] ?? '');
        if (signal.aborted) return;
        const a = document.createElement('a');
        a.href = URL.createObjectURL(new Blob([text], { type: 'text/csv' }));
        a.download = `taxivis-${S.dataset.id}.csv`;
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 10000);
        setStatus(`Exported ${rows.toLocaleString('en-US')} trips${truncated ? ' (the first ones only: the export stops at 250,000)' : ''}.`);
      } catch (err) {
        if (signal.aborted) return;
        setStatus('Export failed: ' + (err instanceof Error ? err.message : String(err)), true);
      }
    });
    window.addEventListener('resize', () => render(), { signal });
  }

  return { wireControls, syncPlotControls };
}
