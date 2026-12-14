import { afterEach, describe, expect, it } from 'vitest';
import { choice, choices, flag, list } from '../src/index';
import { segmented, toggles } from '../src/dom';

class MockElement extends EventTarget {
  children: MockElement[] = [];
  attributes = new Map<string, string>();
  type = '';
  textContent = '';
  className = '';
  title = '';
  disabled = false;

  setAttribute(key: string, value: string) {
    this.attributes.set(key, value);
  }

  append(child: MockElement) {
    this.children.push(child);
  }

  click() {
    if (!this.disabled) this.dispatchEvent(new Event('click'));
  }
}

describe('segmented and toggles (/dom)', () => {
  const originalDocument = globalThis.document;

  afterEach(() => {
    if (originalDocument === undefined) {
      delete (globalThis as { document?: Document }).document;
    } else {
      globalThis.document = originalDocument;
    }
  });

  it('keeps button identity, updates labels and disabled states, and detaches cleanly', () => {
    (globalThis as unknown as { document: { createElement: () => MockElement } }).document = {
      createElement: () => new MockElement(),
    };

    const modes = choice(['2d', '3d'], '3d');
    const settings = choices({
      mode: modes,
      layers: list(choice(['depth', 'risk'], 'depth'), ['depth'], { minimum: 1 }),
      locked: flag(),
    });
    const mode = segmented(settings, 'mode', {
      label: 'Mode',
      text: (id) => id,
      disabled: (_, state) => state.locked,
    });
    const layers = toggles(settings, 'layers', {
      label: 'Layers',
      text: (id) => id,
      title: (id, on) => (on ? `Hide ${id}` : `Show ${id}`),
    });

    const layerButtons = (layers.element as unknown as MockElement).children;
    const [depth, risk] = layerButtons;
    expect(depth.disabled).toBe(true);
    expect(risk.title).toBe('Show risk');

    risk.click();
    expect(settings.value.layers).toEqual(['depth', 'risk']);
    expect(depth.disabled).toBe(false);
    expect(risk.title).toBe('Hide risk');

    depth.click();
    expect(settings.value.layers).toEqual(['risk']);
    expect(risk.disabled).toBe(true);

    const modeButtons = (mode.element as unknown as MockElement).children;
    const [flat] = modeButtons;
    flat.click();
    expect(flat.attributes.get('aria-pressed')).toBe('true');

    settings.set('locked', true);
    expect(flat.disabled).toBe(true);
    expect(flat).toBe(modeButtons[0]);

    layers.dispose();
    depth.click();
    expect(settings.value.layers).toEqual(['risk']);
    mode.dispose();
  });
});
