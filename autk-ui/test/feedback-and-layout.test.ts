import { afterEach, describe, expect, it } from 'vitest';
import { choice, choices, integer, Latest } from '../src/index';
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
  modal,
  panel,
  popover,
  progressBanner,
  rangeSlider,
  segmented,
  tabs,
} from '../src/dom';

class MockStyle {
  private values = new Map<string, string>();
  setProperty(name: string, value: string) {
    this.values.set(name, value);
  }
  getPropertyValue(name: string) {
    return this.values.get(name) ?? '';
  }
}

class MockElement extends EventTarget {
  children: MockElement[] = [];
  attributes = new Map<string, string>();
  style = new MockStyle();
  tagName: string;
  id = '';
  type = '';
  className = '';
  textContent = '';
  title = '';
  value = '';
  min = '';
  max = '';
  step = '';
  src = '';
  alt = '';
  width = 0;
  height = 0;
  disabled = false;
  hidden = false;
  inert = false;
  removed = false;
  focused = false;
  parentElement: MockElement | null = null;

  isConnected = true;
  offsetWidth = 280;
  offsetHeight = 140;
  offsetParent: MockElement | null = null;

  constructor(tagName: string) {
    super();
    this.tagName = tagName;
  }

  contains(node: Node | null): boolean {
    if (!node) return false;
    if ((node as unknown) === this) return true;
    return this.children.some((c) => c.contains(node));
  }

  getBoundingClientRect() {
    return { top: 20, left: 40, right: 160, bottom: 56, width: 120, height: 36 };
  }

  setAttribute(key: string, value: string) {
    this.attributes.set(key, value);
  }

  getAttribute(key: string) {
    return this.attributes.get(key) ?? null;
  }

  removeAttribute(key: string) {
    this.attributes.delete(key);
  }

  append(...nodes: MockElement[]) {
    for (const node of nodes) {
      node.parentElement = this;
      this.children.push(node);
    }
  }

  replaceChildren(...nodes: MockElement[]) {
    this.children = [];
    this.append(...nodes);
  }

  closest(selector: string): MockElement | null {
    let cur: MockElement | null = this;
    while (cur) {
      if (selector.includes('[hidden]') && cur.hidden) return cur;
      if (selector.includes('[inert]') && cur.inert) return cur;
      cur = cur.parentElement;
    }
    return null;
  }

  querySelectorAll(_selector: string): MockElement[] {
    const out: MockElement[] = [];
    const visit = (node: MockElement) => {
      for (const child of node.children) {
        const tag = child.tagName.toLowerCase();
        const tabIndex = child.getAttribute('tabindex');
        const isFocusable =
          ((tag === 'button' || tag === 'input' || tag === 'select' || tag === 'textarea') && !child.disabled && child.type !== 'hidden') ||
          (tag === 'a' && child.getAttribute('href') !== null) ||
          (tabIndex !== null && tabIndex !== '-1');
        if (isFocusable) out.push(child);
        visit(child);
      }
    };
    visit(this);
    return out;
  }

  remove() {
    this.removed = true;
  }

  focus() {
    this.focused = true;
    const doc = (globalThis as unknown as { document?: { activeElement: MockElement | null } }).document;
    if (doc) doc.activeElement = this;
  }

  click() {
    if (!this.disabled) this.dispatchEvent(new Event('click'));
  }
}

function installMockDocument() {
  const doc = new EventTarget() as EventTarget & {
    createElement: (tag: string) => MockElement;
    activeElement: MockElement | null;
    documentElement: MockElement;
  };
  doc.createElement = (tag: string) => new MockElement(tag);
  doc.activeElement = null;
  doc.documentElement = new MockElement('html');
  (globalThis as unknown as { document: typeof doc }).document = doc;
  return doc;
}

describe('Layer 3 controls, feedback, and container-scoped layout shells', () => {
  const originalDocument = globalThis.document;

  afterEach(() => {
    if (originalDocument === undefined) {
      delete (globalThis as { document?: Document }).document;
    } else {
      globalThis.document = originalDocument;
    }
  });

  it('bindTabs preserves app-owned content and IDs and detaches both directions', () => {
    installMockDocument();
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
      label: 'Views', tablist, tab: (value) => slots[value], history: 'push',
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
    installMockDocument();
    const view = choices({ panel: choice(['rank', 'similarity', 'pulses'], 'rank') });
    const t = tabs(view, 'panel', { label: 'Monitor views', text: (k) => k.toUpperCase() });

    const tablist = t.tablist as unknown as MockElement;
    const [rankBtn, simBtn, pulsesBtn] = tablist.children;
    const rankPanel = t.panels.rank as unknown as MockElement;
    const simPanel = t.panels.similarity as unknown as MockElement;
    const pulsesPanel = t.panels.pulses as unknown as MockElement;

    expect(rankBtn.getAttribute('aria-selected')).toBe('true');
    expect(rankBtn.getAttribute('tabindex')).toBe('0');
    expect(simBtn.getAttribute('tabindex')).toBe('-1');
    expect(rankPanel.hidden).toBe(false);
    expect(simPanel.hidden).toBe(true);

    const key = (k: string) => {
      const ev = new Event('keydown', { cancelable: true }) as KeyboardEvent;
      Object.defineProperty(ev, 'key', { value: k });
      tablist.dispatchEvent(ev);
    };

    key('ArrowRight');
    expect(view.value.panel).toBe('similarity');
    expect(simBtn.focused).toBe(true);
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
    rankBtn.click();
    expect(view.value.panel).toBe('pulses');
  });

  it('rangeSlider and numbered segmented controls stay in sync with choices()', () => {
    installMockDocument();
    const view = choices({
      mode: choice(['city', 'local', 'impact'], 'city'),
      maxMin: integer({ min: 15, max: 240, fallback: 60 }),
    });

    const seg = segmented(view, 'mode', { label: 'Mode', numbered: true, text: (m) => m });
    const firstBtn = (seg.element as unknown as MockElement).children[0];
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

    const input = slider.input as unknown as MockElement;
    input.value = '120';
    input.dispatchEvent(new Event('input'));
    expect(view.value.maxMin).toBe(120);
    expect(slider.readout.textContent).toBe('120 min');

    seg.dispose();
    slider.dispose();
  });

  it('feedback: loadingOverlay, guideBar, errorToast, and progressBanner cancel cleanly with Latest', async () => {
    installMockDocument();

    const loading = loadingOverlay({ title: 'Preparing Manhattan' });
    loading.setState('Loading buildings…', 'OSM layers');
    expect((loading.element as unknown as MockElement).hidden).toBe(false);
    loading.showError('WebGPU unavailable');
    expect((loading.element as unknown as MockElement).getAttribute('data-error')).toBe('true');
    loading.hide();
    expect((loading.element as unknown as MockElement).hidden).toBe(true);

    const guide = guideBar({ defaultText: 'Select a mode.' });
    guide.setHint('Click polygon vertices…');
    expect(guide.element.textContent).toBe('Click polygon vertices…');
    guide.reset();
    expect(guide.element.textContent).toBe('Select a mode.');

    const toast = errorToast();
    toast.show(new Error('GPU device lost'));
    expect((toast.element as unknown as MockElement).hidden).toBe(false);
    expect(toast.element.textContent).toBe('GPU device lost');
    toast.clear();
    expect((toast.element as unknown as MockElement).hidden).toBe(true);

    // Cancel must hide the banner immediately and never leave it stuck
    const latest = new Latest();
    const banner = progressBanner({
      onCancel: () => {
        latest.cancel();
        banner.hide();
      },
    });
    const current = latest.start();
    banner.show('Computing shadows…');
    expect((banner.element as unknown as MockElement).hidden).toBe(false);

    (banner.cancelButton as unknown as MockElement).click();
    expect(current()).toBe(false);
    expect(current.signal.aborted).toBe(true);
    expect((banner.element as unknown as MockElement).hidden).toBe(true);

    loading.dispose();
    guide.dispose();
    toast.dispose();
    banner.dispose();
  });

  it('layouts and panels: floatingLayout, gridLayout, bar, panel, drawer, modal, popover, and kpiGrid', () => {
    const doc = installMockDocument();

    const layout = floatingLayout({ topLeftOffsetPx: 58, bottomRightOffsetPx: 112 });
    const layoutEl = layout.element as unknown as MockElement;
    expect(layoutEl.getAttribute('data-full-viewport')).toBeNull();
    expect(layoutEl.style.getPropertyValue('--autk-top-left-offset')).toBe('58px');
    expect(layoutEl.style.getPropertyValue('--autk-bottom-right-offset')).toBe('112px');
    expect(Object.keys(layout.slots)).toEqual([
      'left', 'right', 'banner',
      'topLeft',
      'topCenter',
      'topRight',
      'bottomLeft',
      'bottomCenter',
      'bottomRight',
    ]);

    const fullLayout = floatingLayout({ fullViewport: true });
    expect((fullLayout.element as unknown as MockElement).getAttribute('data-full-viewport')).toBe('true');

    const brandBar = bar({ brand: { title: 'Shadow Profiler' } });
    brandBar.addSeparator();
    expect((brandBar.element as unknown as MockElement).getAttribute('data-brand')).toBe('true');
    expect((brandBar.element as unknown as MockElement).children.at(-1)?.className).toBe('autk-bar-sep');

    const drawerChanges: boolean[] = [];
    const inspector = drawer({
      title: 'Analysis',
      side: 'right',
      open: false,
      bottomClearancePx: 170,
      onOpenChange: (open) => drawerChanges.push(open),
    });
    const drawerEl = inspector.element as unknown as MockElement;
    expect(drawerEl.getAttribute('data-open')).toBe('false');
    expect(drawerEl.getAttribute('aria-hidden')).toBe('true');
    expect(drawerEl.inert).toBe(true);
    expect(drawerEl.style.getPropertyValue('--autk-drawer-bottom-clearance')).toBe('170px');

    inspector.setOpen(true);
    expect(inspector.isOpen()).toBe(true);
    expect(drawerEl.getAttribute('aria-hidden')).toBe('false');
    expect(drawerEl.inert).toBe(false);
    (inspector.closeButton as unknown as MockElement).click();
    expect(inspector.isOpen()).toBe(false);
    expect(drawerEl.getAttribute('aria-hidden')).toBe('true');
    expect(drawerEl.inert).toBe(true);
    expect(drawerChanges).toEqual([true, false]);

    const title = doc.createElement('header') as unknown as HTMLElement;
    const grid = gridLayout({
      columns: ['1.2fr', '1fr'],
      rows: ['1fr', '1fr'],
      areas: ['map scatter', 'map histogram'],
      slots: ['map', 'scatter', 'histogram'] as const,
      brand: { area: 'map', element: title },
    });
    expect((grid.element as unknown as MockElement).style.getPropertyValue('--autk-grid-columns')).toBe('1.2fr 1fr');
    expect((grid.element as unknown as MockElement).style.getPropertyValue('--autk-grid-rows')).toBe('1fr 1fr');
    expect((grid.slots.map as unknown as MockElement).style.getPropertyValue('grid-area')).toBe('map');
    expect((grid.slots.histogram as unknown as MockElement).style.getPropertyValue('grid-area')).toBe('histogram');

    const mapSlot = grid.slots.map as unknown as MockElement;
    expect(mapSlot.getAttribute('data-autk-grid-branded')).toBe('');
    expect(mapSlot.children[0].className).toBe('autk-grid-brand');
    expect(mapSlot.children[0].children[0]).toBe(title);
    expect((grid.slots.scatter as unknown as MockElement).children).toHaveLength(0);

    const card = panel({ title: 'Color range', subtitle: 'Visual only', floating: true });
    expect((card.element as unknown as MockElement).getAttribute('data-floating')).toBe('true');

    // Modal: opens, traps Tab/Shift+Tab focus inside dialog, closes on Escape, invokes onOpenChange
    const modalChanges: boolean[] = [];
    const dlg = modal({ title: 'Export scene', onOpenChange: (o) => modalChanges.push(o) });
    const confirmBtn = doc.createElement('button') as unknown as HTMLElement;
    dlg.footer.append(confirmBtn);
    expect((dlg.element as unknown as MockElement).hidden).toBe(true);
    dlg.setOpen(true);
    expect(dlg.isOpen()).toBe(true);
    expect((dlg.element as unknown as MockElement).hidden).toBe(false);
    expect(doc.activeElement).toBe(dlg.closeButton as unknown as MockElement);

    const dispatchTab = (shiftKey: boolean) => {
      const ev = new Event('keydown', { cancelable: true });
      Object.defineProperty(ev, 'key', { value: 'Tab' });
      Object.defineProperty(ev, 'shiftKey', { value: shiftKey });
      doc.dispatchEvent(ev);
      return ev;
    };

    // Shift+Tab from first focusable element wraps to last (confirmBtn)
    const backTab = dispatchTab(true);
    expect(backTab.defaultPrevented).toBe(true);
    expect(doc.activeElement).toBe(confirmBtn as unknown as MockElement);

    // Tab from last focusable element wraps back to first (closeButton)
    const fwdTab = dispatchTab(false);
    expect(fwdTab.defaultPrevented).toBe(true);
    expect(doc.activeElement).toBe(dlg.closeButton as unknown as MockElement);

    const esc = new Event('keydown', { cancelable: true });
    Object.defineProperty(esc, 'key', { value: 'Escape' });
    doc.dispatchEvent(esc);
    expect(dlg.isOpen()).toBe(false);
    expect(modalChanges).toEqual([true, false]);

    // Popover: syncs aria-expanded on anchor and dismisses on outside click
    const anchor = doc.createElement('button') as unknown as HTMLElement;
    const pop = popover({ anchor, title: 'Display options', placement: 'bottom-end' });
    expect((anchor as unknown as MockElement).getAttribute('aria-expanded')).toBe('false');
    pop.toggle();
    expect(pop.isOpen()).toBe(true);
    expect((anchor as unknown as MockElement).getAttribute('aria-expanded')).toBe('true');
    const outside = new Event('pointerdown');
    Object.defineProperty(outside, 'target', { value: doc.documentElement });
    doc.dispatchEvent(outside);
    expect(pop.isOpen()).toBe(false);

    const kpis = kpiGrid();
    kpis.render([
      { label: 'Mean shadow', value: '42.0 min' },
      { label: 'Net change', value: '+1.20 ha', tone: 'loss' },
    ]);
    expect((kpis.element as unknown as MockElement).hidden).toBe(false);
    expect((kpis.element as unknown as MockElement).children).toHaveLength(2);
    expect((kpis.element as unknown as MockElement).children[1].getAttribute('data-tone')).toBe('loss');

    kpis.clear();
    expect((kpis.element as unknown as MockElement).hidden).toBe(true);

    layout.dispose();
    fullLayout.dispose();
    brandBar.dispose();
    inspector.dispose();
    grid.dispose();
    card.dispose();
    dlg.dispose();
    pop.dispose();
    kpis.dispose();
  });
});
