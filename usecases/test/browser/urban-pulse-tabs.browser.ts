import { afterEach, describe, expect, it } from 'vitest';

let stylesheet: HTMLStyleElement | undefined;
afterEach(() => { stylesheet?.remove(); document.body.replaceChildren(); });

describe('Urban Pulse monitor tab layout', () => {
    it('preserves the 60/40 desktop split and stacks the workspace at narrow widths', async () => {
        const [html, css] = await Promise.all([
            fetch('/usecases/src/urban-pulse/main.html').then(response => response.text()),
            fetch('/usecases/src/urban-pulse/main.css?direct').then(response => response.text()),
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
        const maps = content.querySelector('.maps-column')!;
        const monitor = content.querySelector('.monitor-column')!;
        const cards = [...maps.querySelectorAll('.map-card')];
        const bounds = (element: Element) => element.getBoundingClientRect();
        expect(bounds(maps).width / (bounds(maps).width + bounds(monitor).width)).toBeCloseTo(0.6, 3);
        expect(bounds(cards[0]).height).toBeCloseTo(bounds(cards[1]).height, 0);
        const brand = bounds(content.querySelector('.brand-pill')!);
        const caption = bounds(cards[0].querySelector('.map-caption')!);
        const stage = bounds(cards[0].querySelector('.map-stage')!);
        expect(brand.top - stage.top).toBeCloseTo(10, 0);
        expect(brand.width).toBe(212);
        expect(brand.height).toBe(40);
        const badge = bounds(content.querySelector('.brand-badge')!);
        const title = bounds(content.querySelector('.brand-pill h1')!);
        const brandCenter = (brand.left + brand.right) / 2;
        const groupCenter = (badge.left + title.right) / 2;
        const titleCenter = (title.left + title.right) / 2;
        // Optically balanced between centering the whole badge+title group and centering only the title.
        expect(brandCenter).toBeGreaterThanOrEqual(groupCenter - 1);
        expect(brandCenter).toBeLessThanOrEqual(titleCenter + 1);
        for (const card of cards) {
            const label = bounds(card.querySelector('.map-caption')!);
            const mapStage = bounds(card.querySelector('.map-stage')!);
            expect(label.top - mapStage.top).toBeCloseTo(10, 0);
            expect(label.height).toBe(brand.height);
            expect((label.left + label.right) / 2).toBeCloseTo((mapStage.left + mapStage.right) / 2, 0);
        }
        expect(caption.left).toBeGreaterThan(brand.right);
        expect(content.querySelector('[id^="mapBasemap"], [id^="mapOverlay"]')).toBeNull();
        frame.style.width = '390px';
        await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
        expect(bounds(monitor).top).toBeGreaterThanOrEqual(bounds(maps).bottom);
        expect(bounds(maps).width).toBeCloseTo(bounds(monitor).width, 0);
        expect(bounds(content.querySelector('.brand-pill')!).top).toBeGreaterThan(bounds(cards[0].querySelector('.map-caption')!).bottom);
        for (const card of cards) expect(bounds(card.querySelector('.map-caption')!).height).toBe(brand.height);
        expect(content.documentElement.scrollWidth).toBe(content.documentElement.clientWidth);
    });
    it('keeps every tab the same height with short or overflowing content', async () => {
        const [html, css] = await Promise.all([
            fetch('/usecases/src/urban-pulse/main.html').then(response => response.text()),
            fetch('/usecases/src/urban-pulse/main.css?direct').then(response => response.text()),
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
