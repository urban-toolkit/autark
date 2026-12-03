import { afterEach, describe, expect, it } from 'vitest';

let stylesheet: HTMLStyleElement | undefined;
afterEach(() => { stylesheet?.remove(); document.body.replaceChildren(); });

describe('Urban Pulse monitor tab layout', () => {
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
