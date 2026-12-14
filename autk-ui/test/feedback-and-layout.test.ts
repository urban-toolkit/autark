import { afterEach, describe, expect, it } from 'vitest';
import { choice, choices, integer, Latest } from '../src/index';
import {
  drawer,
  errorToast,
  floatingChrome,
  gridWorkspace,
  guideBar,
  kpiGrid,
  loadingOverlay,
  panelCard,
  progressBanner,
  rangeSlider,
  segmented,
  splitWorkspace,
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
  removed = false;
  focused = false;

  constructor(tagName: string) {
    super();
    this.tagName = tagName;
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
    this.children.push(...nodes);
  }

  replaceChildren(...nodes: MockElement[]) {
    this.children = [...nodes];
  }

  remove() {
    this.removed = true;
  }

  focus() {
    this.focused = true;
  }

  click() {
    if (!this.disabled) this.dispatchEvent(new Event('click'));
  }
}

function installMockDocument() {
  (globalThis as unknown as { document: { createElement: (tag: string) => MockElement } }).document = {
    createElement: (tag: string) => new MockElement(tag),
  };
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

  it('layout shells are container-scoped by default and manage drawer/card/KPI state cleanly', () => {
    installMockDocument();

    const shell = floatingChrome({ brand: { title: 'Shadow Profiler' }, brandOffsetLeftPx: 58 });
    const shellEl = shell.element as unknown as MockElement;
    expect(shellEl.getAttribute('data-full-viewport')).toBeNull();
    expect(shellEl.style.getPropertyValue('--autk-brand-offset-left')).toBe('58px');

    const fullShell = floatingChrome({ fullViewport: true });
    expect((fullShell.element as unknown as MockElement).getAttribute('data-full-viewport')).toBe('true');

    const changes: boolean[] = [];
    const inspector = drawer({
      title: 'Analysis',
      side: 'right',
      open: false,
      bottomClearancePx: 170,
      onOpenChange: (open) => changes.push(open),
    });
    const drawerEl = inspector.element as unknown as MockElement;
    expect(drawerEl.getAttribute('data-open')).toBe('false');
    expect(drawerEl.style.getPropertyValue('--autk-drawer-bottom-clearance')).toBe('170px');

    inspector.setOpen(true);
    expect(inspector.isOpen()).toBe(true);
    (inspector.closeButton as unknown as MockElement).click();
    expect(inspector.isOpen()).toBe(false);
    expect(changes).toEqual([true, false]);

    const split = splitWorkspace({ columns: '1fr 420px' });
    expect((split.element as unknown as MockElement).style.getPropertyValue('--autk-split-columns')).toBe('1fr 420px');

    const grid = gridWorkspace({
      columns: ['1.2fr', '1fr'],
      rows: ['1fr', '1fr'],
      areas: ['map scatter', 'map histogram'],
      slots: ['map', 'scatter', 'histogram'] as const,
    });
    expect((grid.element as unknown as MockElement).style.getPropertyValue('--autk-grid-columns')).toBe('1.2fr 1fr');
    expect((grid.element as unknown as MockElement).style.getPropertyValue('--autk-grid-rows')).toBe('1fr 1fr');
    expect((grid.slots.map as unknown as MockElement).style.getPropertyValue('grid-area')).toBe('map');
    expect((grid.slots.histogram as unknown as MockElement).style.getPropertyValue('grid-area')).toBe('histogram');

    const card = panelCard({ title: 'Pulse Monitor' });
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

    shell.dispose();
    fullShell.dispose();
    inspector.dispose();
    split.dispose();
    grid.dispose();
    card.dispose();
    kpis.dispose();
  });
});
