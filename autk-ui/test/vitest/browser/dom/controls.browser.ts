import { describe, expect, it } from 'vitest';
import { choice, choices, flag, list } from '../../../../src/index';
import { segmented, toggles } from '../../../../src/dom';

describe('segmented and toggles (/dom)', () => {
  it('keeps button identity, updates labels and disabled states, and detaches cleanly', () => {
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

    const layerButtons = layers.element.querySelectorAll('button');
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

    const modeButtons = mode.element.querySelectorAll('button');
    const [flat] = modeButtons;
    flat.click();
    expect(flat.getAttribute('aria-pressed')).toBe('true');

    settings.set('locked', true);
    expect(flat.disabled).toBe(true);
    expect(mode.element.querySelector('button')).toBe(flat);

    layers.dispose();
    depth.click();
    expect(settings.value.layers).toEqual(['risk']);
    mode.dispose();
  });
});
