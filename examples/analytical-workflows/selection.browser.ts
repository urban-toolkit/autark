import { PlotEvent } from '@urban-toolkit/autk-plot';
import { expect, it } from 'vitest';
import { mount } from './selection.mjs';

it('distinguishes population, brush and clear on the same plot', async () => {
  const html = await fetch('/examples/analytical-workflows/index.html').then(r => r.text());
  const page = new DOMParser().parseFromString(html, 'text/html');
  const css = document.head.appendChild(page.querySelector('style')!);
  const root = document.body.appendChild(page.querySelector('main')!);
  const app = await mount(root);
  try {
    const status = root.querySelector('output')!;
    expect(status.textContent).toContain('3 of 6 match · A, C, F');
    expect(app.plot.selection).toHaveLength(2);
    const scope = root.querySelector('select')!;
    scope.value = 'sample';
    scope.dispatchEvent(new Event('change'));
    expect(status.textContent).toContain('2 of 5 match · A, C');
    root.querySelector<HTMLButtonElement>('#clear')!.click();
    expect(app.plot.selection).toHaveLength(0);
    expect(status.textContent).toBe('Selection cleared');

    const overlay = root.querySelector<SVGRectElement>('.autkBrush .overlay')!;
    const rect = overlay.getBoundingClientRect();
    const brush = root.querySelector<SVGRectElement>('.autkBrush .selection')!;
    const events: string[] = [];
    app.plot.events.on(PlotEvent.BRUSH, event => {
      if (event.phase === 'end') events.push(event.source ?? 'unknown');
    });
    function drag(x: number, y: number, dx: number, dy: number) {
      const mouse = (type: string, clientX: number, clientY: number) => new MouseEvent(type, {
        bubbles: true, view: window, button: 0, buttons: type === 'mouseup' ? 0 : 1, clientX, clientY,
      });
      overlay.dispatchEvent(mouse('mousedown', x, y));
      window.dispatchEvent(mouse('mousemove', x + dx, y + dy));
      window.dispatchEvent(mouse('mouseup', x + dx, y + dy));
    }
    drag(rect.left + 1, rect.top + 1, rect.width - 2, rect.height - 2);
    expect(status.textContent).toContain('match');
    expect(app.plot.selection.length).toBeGreaterThan(0);
    expect(brush.style.display).not.toBe('none');

    // Locate unplotted F (4200, 44) from the extrema of the two linear axes.
    const points = [...root.querySelectorAll<SVGCircleElement>('circle.autkMark')].map(mark => mark.getBoundingClientRect());
    const at = (values: number[], fraction: number) => Math.min(...values) + fraction * (Math.max(...values) - Math.min(...values));
    const x = at(points.map(p => p.left + p.width / 2), (4200 - 1200) / (8000 - 1200));
    const y = at(points.map(p => p.top + p.height / 2), (85 - 44) / (85 - 20));
    drag(x - 6, y - 6, 12, 12);
    expect(status.textContent).toContain('0 of 5 match');
    expect(app.plot.selection).toHaveLength(0);
    scope.value = 'all';
    scope.dispatchEvent(new Event('change'));
    expect(status.textContent).toContain('1 of 6 match · F');
    expect(brush.style.display).not.toBe('none');
    expect(app.plot.selection).toHaveLength(0);
    scope.value = 'sample';
    scope.dispatchEvent(new Event('change'));
    expect(status.textContent).toContain('0 of 5 match');
    expect(events).toEqual(['pointer', 'pointer']);
    // D3 suppresses the click immediately following a drag until the next task.
    await new Promise(resolve => setTimeout(resolve, 0));
    root.querySelector<HTMLButtonElement>('#preset')!.click();
    expect(status.textContent).toContain('A, C');
    expect(brush.style.display).toBe('none');
    expect(events).toEqual(['pointer', 'pointer']);
    const compute = root.querySelector<HTMLButtonElement>('#volume')!;
    await compute.onclick!(new PointerEvent('click'));
    expect(root.querySelector('tbody tr td:last-child')!.textContent,
      root.querySelector('#measure')!.textContent!).toBe('87,500');
    expect(app.map, root.querySelector('#map-note')!.textContent!).toBeDefined();
    expect(app.map!.getFeatureIndex('lots').idsAt([0, 2, 5])).toHaveLength(3);
  } finally {
    app.dispose();
    root.remove();
    css.remove();
  }
});
