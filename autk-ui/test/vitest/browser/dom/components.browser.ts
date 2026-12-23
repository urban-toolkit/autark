import { describe, expect, it } from 'vitest';
import { choice, choices, integer, Latest } from '../../../../src/index';
import {
  bar,
  bindTabs,
  drawer,
  errorToast,
  floatingLayout,
  gridLayout,
  guideBar,
  kpiGrid,
  loadingOverlay,
  panel,
  progressBanner,
  rangeSlider,
  segmented,
  tabs,
} from '../../../../src/dom';

describe('bindings and controls', () => {
  it('bindTabs preserves app-owned content and IDs and detaches both directions', () => {
    const view = choices({ tab: choice(['list', 'chart'], 'chart') });
    const tablist = document.createElement('nav');
    const makeTab = () => {
      const button = document.createElement('button');
      tablist.append(button);
      return { button, panel: document.createElement('section') };
    };
    const slots = { list: makeTab(), chart: makeTab() };
    const canvas = document.createElement('canvas');
    slots.chart.panel.append(canvas);
    slots.chart.panel.id = 'plot';
    slots.chart.button.id = 'show-plot';
    const dispose = bindTabs(view, 'tab', {
      label: 'Views',
      tablist,
      tab: (value) => slots[value],
      history: 'push',
    });
    expect(slots.chart.button.getAttribute('aria-controls')).toBe('plot');
    expect(slots.chart.panel.getAttribute('aria-labelledby')).toBe('show-plot');
    expect(slots.list.panel.hidden).toBe(true);
    slots.list.button.dispatchEvent(new Event('click'));
    expect(view.value.tab).toBe('list');
    expect(slots.chart.panel.hidden).toBe(true);
    view.set('tab', 'chart');
    expect(slots.chart.panel.contains(canvas)).toBe(true);
    expect(slots.chart.panel.hidden).toBe(false);
    dispose();
    slots.list.button.dispatchEvent(new Event('click'));
    expect(view.value.tab).toBe('chart');
    view.set('tab', 'list');
    expect(slots.chart.panel.hidden).toBe(false);
  });

  it('tabs: syncs aria-selected/hidden panels and supports Arrow/Home/End keyboard navigation', () => {
    const view = choices({ panel: choice(['rank', 'similarity', 'pulses'], 'rank') });
    const t = tabs(view, 'panel', { label: 'Monitor views', text: (k) => k.toUpperCase() });

    document.body.append(t.element);
    const tablist = t.tablist;
    const [rankBtn, simBtn, pulsesBtn] = tablist.querySelectorAll('button');
    const rankPanel = t.panels.rank;
    const simPanel = t.panels.similarity;
    const pulsesPanel = t.panels.pulses;

    expect(rankBtn.getAttribute('aria-selected')).toBe('true');
    expect(rankBtn.getAttribute('tabindex')).toBe('0');
    expect(simBtn.getAttribute('tabindex')).toBe('-1');
    expect(rankPanel.hidden).toBe(false);
    expect(simPanel.hidden).toBe(true);

    const key = (k: string) => {
      tablist.dispatchEvent(new KeyboardEvent('keydown', { key: k, cancelable: true }));
    };

    key('ArrowRight');
    expect(view.value.panel).toBe('similarity');
    expect(document.activeElement).toBe(simBtn);
    expect(simPanel.hidden).toBe(false);
    expect(rankPanel.hidden).toBe(true);

    key('End');
    expect(view.value.panel).toBe('pulses');
    expect(pulsesPanel.hidden).toBe(false);

    key('Home');
    expect(view.value.panel).toBe('rank');
    expect(rankPanel.hidden).toBe(false);

    key('ArrowLeft');
    expect(view.value.panel).toBe('pulses');
    expect(pulsesBtn.getAttribute('aria-selected')).toBe('true');

    t.dispose();
    t.element.remove();
    rankBtn.click();
    expect(view.value.panel).toBe('pulses');
  });

  it('rangeSlider and numbered segmented controls stay in sync with choices()', () => {
    const view = choices({
      mode: choice(['city', 'local', 'impact'], 'city'),
      maxMin: integer({ min: 15, max: 240, fallback: 60 }),
    });

    const seg = segmented(view, 'mode', { label: 'Mode', numbered: true, text: (m) => m });
    const firstBtn = seg.element.children[0];
    expect(firstBtn.children[0].className).toBe('autk-step-badge');
    expect(firstBtn.children[0].textContent).toBe('1');

    const slider = rangeSlider(view, 'maxMin', {
      label: 'Max shadow',
      min: 15,
      max: 240,
      step: 5,
      format: (v) => `${v} min`,
    });
    expect(slider.readout.textContent).toBe('60 min');

    const input = slider.input;
    input.value = '120';
    input.dispatchEvent(new Event('input'));
    expect(view.value.maxMin).toBe(120);
    expect(slider.readout.textContent).toBe('120 min');

    seg.dispose();
    slider.dispose();
  });
});

describe('feedback', () => {
  it('shows loading and error states and restores guidance', () => {
    const loading = loadingOverlay({ title: 'Preparing Manhattan' });
    loading.setState('Loading buildings…', 'OSM layers');
    expect(loading.element.hidden).toBe(false);
    loading.showError('WebGPU unavailable');
    expect(loading.element.getAttribute('data-error')).toBe('true');
    loading.hide();
    expect(loading.element.hidden).toBe(true);

    const guide = guideBar({ defaultText: 'Select a mode.' });
    guide.setHint('Click polygon vertices…');
    expect(guide.element.textContent).toBe('Click polygon vertices…');
    guide.reset();
    expect(guide.element.textContent).toBe('Select a mode.');

    const toast = errorToast();
    toast.show(new Error('GPU device lost'));
    expect(toast.element.hidden).toBe(false);
    expect(toast.element.textContent).toBe('GPU device lost');
    toast.clear();
    expect(toast.element.hidden).toBe(true);

    loading.dispose();
    guide.dispose();
    toast.dispose();
  });

  it('canceling progress aborts the active request and hides the banner', () => {
    const latest = new Latest();
    const banner = progressBanner({
      onCancel: () => {
        latest.cancel();
        banner.hide();
      },
    });
    const current = latest.start();
    banner.show('Computing shadows…');
    expect(banner.element.hidden).toBe(false);

    expect(banner.cancelButton).toBeDefined();
    banner.cancelButton!.click();
    expect(current()).toBe(false);
    expect(current.signal.aborted).toBe(true);
    expect(banner.element.hidden).toBe(true);

    banner.dispose();
  });
});

describe('layout components', () => {
  it('sets floating offsets and a full viewport only on request', () => {
    const layout = floatingLayout({ topLeftOffsetPx: 58, bottomRightOffsetPx: 112 });
    const layoutEl = layout.element;
    expect(layoutEl.getAttribute('data-full-viewport')).toBeNull();
    expect(layoutEl.style.getPropertyValue('--autk-top-left-offset')).toBe('58px');
    expect(layoutEl.style.getPropertyValue('--autk-bottom-right-offset')).toBe('112px');
    expect(Object.keys(layout.slots)).toEqual([
      'left',
      'right',
      'banner',
      'topLeft',
      'topCenter',
      'topRight',
      'bottomLeft',
      'bottomCenter',
      'bottomRight',
    ]);

    const fullLayout = floatingLayout({ fullViewport: true });
    expect(fullLayout.element.getAttribute('data-full-viewport')).toBe('true');

    layout.dispose();
    fullLayout.dispose();
  });

  it('names the toolbar and keeps the decorative brand image out of its accessible name', () => {
    const tools = bar({
      brand: { title: 'Explorer', logoSrc: 'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg"/>' },
      ariaLabel: 'Map actions',
    });
    expect(tools.element.getAttribute('role')).toBe('toolbar');
    expect(tools.element.getAttribute('aria-label')).toBe('Map actions');
    expect(tools.element.getAttribute('data-brand')).toBe('true');
    expect(tools.element.querySelector('img')?.alt).toBe('');
    expect(tools.element.textContent).toContain('Explorer');
    tools.addSeparator();
    expect(tools.element.lastElementChild?.className).toBe('autk-bar-sep');
    tools.dispose();
  });

  it('updates panel headings without replacing the mounted content', () => {
    const card = panel({ title: 'Color range', floating: true });
    const chart = document.createElement('canvas');
    card.body.append(chart);
    expect(card.element.getAttribute('data-floating')).toBe('true');
    const title = card.header!.querySelector('h2')!;
    const subtitle = card.header!.querySelector('span')!;
    expect(subtitle.hidden).toBe(true);
    card.setSubtitle('Last 30 days');
    card.setTitle('');
    expect(title.hidden).toBe(true);
    expect(subtitle.hidden).toBe(false);
    expect(subtitle.textContent).toBe('Last 30 days');
    card.setTitle('Distribution');
    card.setSubtitle('');
    expect(title.hidden).toBe(false);
    expect(title.textContent).toBe('Distribution');
    expect(subtitle.hidden).toBe(true);
    expect(card.body.firstChild).toBe(chart);
    card.dispose();
  });

  it('keeps drawer visibility, inert state and notifications synchronized', () => {
    const drawerChanges: boolean[] = [];
    const inspector = drawer({
      title: 'Analysis',
      side: 'right',
      open: false,
      bottomClearancePx: 170,
      onOpenChange: (open) => drawerChanges.push(open),
    });
    const drawerEl = inspector.element;
    expect(drawerEl.getAttribute('data-open')).toBe('false');
    expect(drawerEl.getAttribute('aria-hidden')).toBe('true');
    expect(drawerEl.inert).toBe(true);
    expect(drawerEl.style.getPropertyValue('--autk-drawer-bottom-clearance')).toBe('170px');

    inspector.setOpen(true);
    expect(inspector.isOpen()).toBe(true);
    expect(drawerEl.getAttribute('aria-hidden')).toBe('false');
    expect(drawerEl.inert).toBe(false);
    inspector.closeButton.click();
    expect(inspector.isOpen()).toBe(false);
    expect(drawerEl.getAttribute('aria-hidden')).toBe('true');
    expect(drawerEl.inert).toBe(true);
    expect(drawerChanges).toEqual([true, false]);

    inspector.dispose();
  });

  it('places a supplied brand in its named grid slot', () => {
    const title = document.createElement('header');
    const grid = gridLayout({
      columns: ['1.2fr', '1fr'],
      rows: ['1fr', '1fr'],
      areas: ['map scatter', 'map histogram'],
      slots: ['map', 'scatter', 'histogram'] as const,
      brand: { area: 'map', element: title },
    });
    expect(grid.element.style.getPropertyValue('--autk-grid-columns')).toBe('1.2fr 1fr');
    expect(grid.element.style.getPropertyValue('--autk-grid-rows')).toBe('1fr 1fr');
    expect(grid.slots.map.style.getPropertyValue('grid-area')).toBe('map');
    expect(grid.slots.histogram.style.getPropertyValue('grid-area')).toBe('histogram');

    const mapSlot = grid.slots.map;
    expect(mapSlot.getAttribute('data-autk-grid-branded')).toBe('');
    expect(mapSlot.children[0].className).toBe('autk-grid-brand');
    expect(mapSlot.children[0].children[0]).toBe(title);
    expect(grid.slots.scatter.children).toHaveLength(0);

    grid.dispose();
  });

  it('sets the tone of a KPI and hides the grid on clear', () => {
    const kpis = kpiGrid();
    kpis.render([
      { label: 'Mean shadow', value: '42.0 min' },
      { label: 'Net change', value: '+1.20 ha', tone: 'loss' },
    ]);
    expect(kpis.element.hidden).toBe(false);
    expect(kpis.element.children).toHaveLength(2);
    expect(kpis.element.children[1].getAttribute('data-tone')).toBe('loss');

    kpis.clear();
    expect(kpis.element.hidden).toBe(true);

    kpis.dispose();
  });
});
