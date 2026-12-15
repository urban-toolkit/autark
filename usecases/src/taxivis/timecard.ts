// The shared time window (fields, arrows, chart brush) and its recurrence (weekday and hour cells).
import { toInput, type WorkspaceState } from './state';
import { HOUR, Recurrence, isRecurrent } from './sql';

export function createTimecard(state: WorkspaceState) {
  const { $, S, hooks } = state;
  const windowLabel = new Intl.DateTimeFormat('en-US', {
    timeZone: 'UTC', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  });

  /** Keep the time fields and Queries summary in sync. */
  function syncTime() {
    const { win } = S.time;
    $<HTMLInputElement>('#t-start').value = toInput(win.start);
    $<HTMLInputElement>('#t-end').value = toInput(win.end);
    const summary = $('#active-window');
    summary.textContent = `Time window · ${windowLabel.format(win.start * 1000)} to ${windowLabel.format(win.end * 1000)} ET`;
    summary.hidden = false;
    renderRecurrent();
  }

  function setWindow(start: number, end: number) {
    start = Math.max(S.domain[0], start); end = Math.min(S.domain[1], end);
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) {
      syncTime();
      return;
    }
    S.time.win = { start, end };
    syncTime();
    hooks.refresh();
  }

  function shiftWindow(direction: 1 | -1) {
    const { win } = S.time;
    const length = win.end - win.start;
    let start = win.start + direction * S.stepSeconds;
    start = Math.min(Math.max(S.domain[0], start), S.domain[1] - length);
    setWindow(start, start + length);
  }

  // ---------- recurrent selection ----------
  const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  const DAY_NAMES = WEEKDAYS.map(day => day.slice(0, 3));

  /** The stretches of the window that the recurrent selection keeps, for shading the time series. */
  function recurrentBands(): [number, number][] {
    const { win, rec } = S.time;
    if (!isRecurrent(rec)) return [];
    const out: [number, number][] = [];
    let run: number | null = null;
    for (let t = Math.floor(win.start / HOUR) * HOUR; t < win.end; t += HOUR) {
      const d = new Date(t * 1000);
      const on = rec.days[d.getUTCDay()] && rec.hours[d.getUTCHours()];
      if (on && run === null) run = Math.max(t, win.start);
      if (!on && run !== null) { out.push([run, t]); run = null; }
    }
    if (run !== null) out.push([run, win.end]);
    return out;
  }

  /** "8-10, 16-19" for the true runs of a flag list. */
  function runs(flags: boolean[], name: (i: number) => string): string {
    const out: string[] = [];
    for (let i = 0; i < flags.length; i++) {
      if (!flags[i]) continue;
      let j = i;
      while (j + 1 < flags.length && flags[j + 1]) j++;
      out.push(j === i ? name(i) : `${name(i)}-${name(j)}`);
      i = j;
    }
    return out.join(', ') || 'none';
  }

  function renderRecurrent() {
    const { rec } = S.time;
    syncCells($('#t-days'), rec.days, 'day');
    syncCells($('#t-hours'), rec.hours, 'hour');
    $('#rec-summary').textContent = isRecurrent(rec)
      ? `${rec.days.every(Boolean) ? 'every day' : runs(rec.days, i => DAY_NAMES[i])}, ${rec.hours.every(Boolean) ? 'all hours' : runs(rec.hours, i => `${i}h`)}`
      : 'every day, all hours';
  }

  function syncCells(group: HTMLElement, flags: boolean[], kind: 'day' | 'hour') {
    if (!group.childElementCount) {
      group.append(...flags.map((_, index) => {
        const button = document.createElement('button');
        const hour = String(index).padStart(2, '0');
        button.type = 'button';
        button.className = 'autk-btn';
        button.textContent = kind === 'day' ? DAY_NAMES[index] : hour;
        button.dataset.kind = kind;
        button.dataset.index = String(index);
        button.setAttribute('aria-label', kind === 'day' ? WEEKDAYS[index] : `${hour}:00 to ${hour}:59`);
        return button;
      }));
    }
    flags.forEach((on, index) => group.children[index].setAttribute('aria-pressed', String(on)));
  }

  const PRESETS: Record<string, (r: Recurrence) => void> = {
    all: r => { r.days.fill(true); r.hours.fill(true); },
    weekdays: r => { r.days.forEach((_, i) => { r.days[i] = i >= 1 && i <= 5; }); },
    weekends: r => { r.days.forEach((_, i) => { r.days[i] = i === 0 || i === 6; }); },
    rush: r => { r.hours.forEach((_, i) => { r.hours[i] = (i >= 7 && i <= 9) || (i >= 16 && i <= 18); }); },
    night: r => { r.hours.forEach((_, i) => { r.hours[i] = i >= 22 || i <= 4; }); },
  };

  /** Click toggles a cell; dragging paints the cells it passes with the new state. One refresh, when the pointer is released. */
  function wireRecurrent(signal: AbortSignal) {
    let paint: { pointerId: number; value: boolean } | null = null;
    const set = (b: HTMLElement, value: boolean) => {
      const i = Number(b.dataset.index);
      (b.dataset.kind === 'day' ? S.time.rec.days : S.time.rec.hours)[i] = value;
      b.setAttribute('aria-pressed', String(value));
    };
    const cellOf = (e: PointerEvent) => (document.elementFromPoint(e.clientX, e.clientY) as HTMLElement | null)?.closest<HTMLElement>('[data-kind]') ?? null;
    const refresh = () => {
      renderRecurrent();
      void hooks.refresh();
    };
    for (const id of ['#t-days', '#t-hours']) {
      const group = $(id);
      group.addEventListener('pointerdown', e => {
        const b = (e.target as HTMLElement).closest<HTMLElement>('[data-kind]');
        if (!b || e.button !== 0 || paint) return;
        e.preventDefault();
        b.focus({ preventScroll: true });
        paint = { pointerId: e.pointerId, value: b.getAttribute('aria-pressed') !== 'true' };
        set(b, paint.value);
      });
      group.addEventListener('pointermove', e => {
        if (paint?.pointerId !== e.pointerId) return;
        const b = cellOf(e);
        if (b && b.parentElement === group) set(b, paint.value);
      });
      group.addEventListener('click', e => {
        // Keyboard and assistive activation have no pointer gesture to handle.
        const b = (e.target as HTMLElement).closest<HTMLElement>('[data-kind]');
        if (e.detail || !b) return;
        set(b, b.getAttribute('aria-pressed') !== 'true');
        refresh();
      });
    }
    const finishPaint = (e: PointerEvent) => {
      if (paint?.pointerId !== e.pointerId) return;
      paint = null;
      refresh();
    };
    document.addEventListener('pointerup', finishPaint, { signal });
    document.addEventListener('pointercancel', finishPaint, { signal });
    $('.presets').addEventListener('click', e => {
      const name = (e.target as HTMLElement).closest<HTMLElement>('[data-preset]')?.dataset.preset;
      if (!name) return;
      PRESETS[name](S.time.rec);
      refresh();
    });
  }

  return { syncTime, setWindow, shiftWindow, recurrentBands, wireRecurrent };
}
