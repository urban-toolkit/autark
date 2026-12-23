import { bindPulseLayout } from '../../../../src/pulse/layout';
import { afterEach, describe, expect, it } from 'vitest';

let stylesheet: HTMLStyleElement | undefined;
afterEach(() => { stylesheet?.remove(); document.body.replaceChildren(); });

describe('Urban Pulse monitor tab layout', () => {
    it('keeps a full-width title above the maps and reuses both canvases and the inspector across sizes', async () => {
        const [html, css] = await Promise.all([
            fetch('/usecases/src/pulse/main.html').then(response => response.text()),
            fetch('/usecases/src/pulse/main.css?direct').then(response => response.text()),
        ]);
        const page = new DOMParser().parseFromString(html, 'text/html');
        page.querySelectorAll('script, link').forEach(element => element.remove());
        const style = page.createElement('style');
        style.textContent = css;
        page.head.append(style);
        const frame = document.createElement('iframe');
        frame.style.cssText = 'width:1440px;height:900px;border:0';
        frame.srcdoc = page.documentElement.outerHTML;
        await new Promise<void>(resolve => { frame.onload = () => resolve(); document.body.append(frame); });
        const content = frame.contentDocument!;
        const layout = bindPulseLayout(content.getElementById('app')!);
        const maps = content.querySelector('.maps-column')!;
        const monitor = content.querySelector('.monitor-column')!;
        const key = content.getElementById('legendPanel')!;
        const legend = key.querySelector('details')!;
        const summary = legend.querySelector('summary')!;
        const scale = content.createElement('div');
        scale.className = 'autk-color-key';
        scale.innerHTML = '<strong>Event density (both maps)</strong><div class="autk-color-ramp"></div><div class="autk-color-ticks"></div>';
        content.getElementById('legendSlot')!.append(scale);
        const cards = [...maps.querySelectorAll('.map-card')];
        const bounds = (element: Element) => element.getBoundingClientRect();
        const settle = async () => {
            for (let step = 0; step < 4; step++) await new Promise(resolve => requestAnimationFrame(resolve));
        };
        const brand = content.querySelector('.brand-pill')!;
        let toggle = content.querySelector<HTMLButtonElement>('.autk-grid-toggle')!;
        let handle = content.querySelector<HTMLElement>('.autk-grid-rail .autk-resize-handle')!;
        const canvases = cards.map(card => card.querySelector('canvas'));
        const checkDesktopKey = () => {
            expect(cards[1].contains(key)).toBe(true);
            expect(legend.open && summary.hidden).toBe(true);
            expect(bounds(scale).height).toBeGreaterThan(0);
            expect(bounds(key).width).toBeCloseTo(250, 0);
            expect(bounds(key).right).toBeLessThan(bounds(cards[1]).right);
            expect(bounds(key).bottom).toBeLessThan(bounds(cards[1]).bottom);
            expect(key.scrollHeight).toBeLessThanOrEqual(key.clientHeight + 1);
        };
        const checkTop = () => {
            const bar = bounds(brand);
            expect(bar.top).toBe(0);
            expect(bar.left).toBe(0);
            expect(bar.width).toBe(content.documentElement.clientWidth);
            expect(bar.bottom).toBeLessThanOrEqual(bounds(maps).top);
            expect(brand.querySelector('button')).toBeNull();
            expect(bounds(brand.querySelector('h1')!).right).toBeLessThan(bar.right);
            expect(content.documentElement.scrollWidth).toBe(content.documentElement.clientWidth);
            expect(content.documentElement.scrollHeight).toBe(content.documentElement.clientHeight);
        };
        await settle();
        checkDesktopKey();
        const desktop = layout.inspector.getSize();
        expect(bounds(maps).width / (bounds(maps).width + desktop)).toBeCloseTo(0.6, 3);
        expect(bounds(cards[0]).height).toBeCloseTo(bounds(cards[1]).height, 0);
        checkTop();
        for (const card of cards) {
            const label = bounds(card.querySelector('.map-caption')!);
            const stage = bounds(card.querySelector('.map-stage')!);
            expect(label.top - stage.top).toBeCloseTo(10, 0);
            expect((label.left + label.right) / 2).toBeCloseTo((stage.left + stage.right) / 2, 0);
        }
        expect(content.querySelector('[id^="mapBasemap"], [id^="mapOverlay"]')).toBeNull();
        const headings = [...content.querySelectorAll('.trio-col-head > span:first-child')];
        expect(headings).toHaveLength(3);
        expect(bounds(headings[0]).top).toBe(bounds(headings[1]).top);
        for (const label of headings) expect(label.scrollWidth).toBeLessThanOrEqual(label.clientWidth);
        frame.style.width = '1150px';
        await settle();
        expect(bounds(headings[1]).top).toBeGreaterThan(bounds(headings[0]).bottom);
        for (const label of headings) expect(label.scrollWidth).toBeLessThanOrEqual(label.clientWidth);
        layout.inspector.setSize(2000);
        expect(bounds(maps).width).toBeGreaterThanOrEqual(440);
        frame.style.height = '500px';
        await settle();
        checkDesktopKey();
        // The map credits occupy the bottom 22px and the drawing controls the right 46px.
        expect(bounds(cards[1]).bottom - bounds(key).bottom).toBeGreaterThan(22);
        expect(bounds(cards[1]).right - bounds(key).right).toBeGreaterThan(46);
        frame.style.height = '900px';
        await settle();
        layout.inspector.setSize(420);
        expect(bounds(maps).right).toBeLessThan(bounds(handle).left);
        toggle.click();
        expect(bounds(monitor).width).toBe(0);
        expect(toggle.getAttribute('aria-expanded')).toBe('false');
        toggle.click();
        expect(layout.inspector.getSize()).toBeCloseTo(420, 0);
        layout.inspector.setSize(desktop);
        for (const [width, height] of [[390, 844], [320, 640], [844, 390]]) {
            frame.style.width = width + 'px';
            frame.style.height = height + 'px';
            await settle();
            checkTop();
            toggle = content.querySelector<HTMLButtonElement>('.autk-grid-toggle')!;
            handle = content.querySelector<HTMLElement>('.autk-grid-rail .autk-resize-handle')!;
            expect(layout.inspector.isCollapsed()).toBe(true);
            expect(bounds(monitor).height).toBe(0);
            expect(toggle.textContent).toBe('Inspector');
            expect(bounds(maps).bottom).toBe(height);
            expect(bounds(toggle).bottom).toBeLessThanOrEqual(bounds(maps).bottom);
            expect(legend.open || summary.hidden).toBe(false);
            expect(bounds(key).width).toBeCloseTo(bounds(toggle).width, 0);
            expect(bounds(key).height).toBeGreaterThan(0);
            expect(bounds(key).bottom).toBeLessThanOrEqual(bounds(toggle).top);
            const collapsedTop = bounds(key).top;
            const viewports = () => canvases.map(canvas => bounds(canvas!).toJSON());
            const before = viewports();
            toggle.click();
            await settle();
            expect(viewports()).toEqual(before);
            expect(bounds(key).top).toBeLessThan(collapsedTop);
            expect(bounds(key).bottom).toBeLessThanOrEqual(bounds(handle).top);
            expect(handle.getAttribute('aria-orientation')).toBe('horizontal');
            expect(bounds(monitor).width).toBeCloseTo(bounds(key).width, 0);
            expect(bounds(monitor.querySelector('.explorer-card')!).height).toBeGreaterThan(340);
            expect(bounds(monitor.querySelector('.beats-card')!).height).toBeGreaterThan(250);
            if (width === 390) expect(bounds(cards[1]).bottom).toBeLessThanOrEqual(bounds(maps).bottom + 1);
            legend.open = true;
            await settle();
            expect(viewports()).toEqual(before);
            expect(bounds(legend).top).toBeGreaterThan(bounds(maps).top);
            expect(bounds(legend).bottom).toBeLessThanOrEqual(bounds(handle).top);
            legend.open = false;
            await settle();
            const partial = layout.inspector.getSize();
            const keyTop = bounds(key).top;
            handle.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }));
            const growth = layout.inspector.getSize() - partial;
            // Landscape can clamp the upper snap point to keep part of the map exposed.
            expect(growth).toBeGreaterThan(height < 400 ? 32 : 48);
            expect(bounds(key).top).toBeCloseTo(keyTop - growth, 0);
            expect(viewports()).toEqual(before);
            expect(bounds(key).bottom).toBeLessThanOrEqual(bounds(handle).top);
            expect(bounds(monitor).bottom).toBeLessThanOrEqual(height);
            for (const [index, card] of cards.entries()) {
                expect(card.querySelector('canvas')).toBe(canvases[index]);
                expect(bounds(card).height).toBeGreaterThanOrEqual(204);
                expect(bounds(card.querySelector('.map-caption')!).right).toBeLessThan(bounds(card).right - 40);
            }
            handle.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
            expect(layout.inspector.getSize()).toBeCloseTo(partial, 0);
            toggle.click();
        }
        frame.style.width = '1440px';
        frame.style.height = '900px';
        await settle();
        checkDesktopKey();
        expect(content.querySelector('#legendSlot .autk-color-key')).toBe(scale);
        expect(layout.inspector.getSize()).toBeCloseTo(desktop, 0);
        expect(content.querySelector('.autk-grid-toggle')!.getAttribute('aria-expanded')).toBe('true');
        layout.dispose();
    });
    it('keeps every tab the same height with short or overflowing content', async () => {
        const [html, css] = await Promise.all([
            fetch('/usecases/src/pulse/main.html').then(response => response.text()),
            fetch('/usecases/src/pulse/main.css?direct').then(response => response.text()),
        ]);
        stylesheet = document.createElement('style');
        stylesheet.textContent = css;
        document.head.append(stylesheet);
        const page = new DOMParser().parseFromString(html, 'text/html');
        const card = document.importNode(page.querySelector('.explorer-card')!, true);
        document.body.append(card);
        const panels = [...card.querySelectorAll<HTMLElement>('.explorer-panel')];
        const initialHeight = card.getBoundingClientRect().height;
        for (const active of panels) {
            panels.forEach(panel => { panel.hidden = panel !== active; });
            expect(active.getBoundingClientRect().height).toBe(340);
            expect(card.getBoundingClientRect().height).toBe(initialHeight);
            const longContent = document.createElement('div');
            longContent.style.cssText = 'height:1000px;flex-shrink:0';
            active.append(longContent);
            expect(active.scrollHeight).toBeGreaterThan(active.clientHeight);
            expect(card.getBoundingClientRect().height).toBe(initialHeight);
            longContent.remove();
        }
    });
});
