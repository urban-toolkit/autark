import { afterEach, describe, expect, it } from 'vitest';

afterEach(() => document.body.replaceChildren());

describe('shared use-case startup loader', () => {
    it('matches across Urban Pulse, Urbane, and Shadow Profiler and stays anchored as copy changes', async () => {
        const appearances = await Promise.all(['urban-pulse', 'urbane', 'shadows'].map(async app => {
            const path = `/usecases/src/${app}`;
            const html = await fetch(`${path}/main.html`).then(response => response.text());
            const page = new DOMParser().parseFromString(html, 'text/html');
            const frame = document.createElement('iframe');
            frame.style.cssText = 'width:800px;height:600px;border:0';
            frame.srcdoc = `<!doctype html><link rel="stylesheet" href="${path}/main.css">${page.querySelector('#loading-overlay')!.outerHTML}`;
            await new Promise<void>(resolve => { frame.onload = () => resolve(); document.body.append(frame); });
            const doc = frame.contentDocument!;
            const overlay = doc.getElementById('loading-overlay')!;
            const box = doc.getElementById('loading-box')!;
            const spinner = doc.getElementById('loading-spinner')!;
            const css = (element: HTMLElement) => frame.contentWindow!.getComputedStyle(element);
            const before = spinner.offsetTop + box.offsetTop;
            doc.getElementById('loading-note')!.textContent = 'Loading map geometry and original event records for the selected location. '.repeat(5);
            expect(spinner.offsetTop + box.offsetTop).toBe(before);
            expect(css(spinner).width).toBe('34px');
            expect(css(spinner).animationName).toBe('autk-loading-spin');
            overlay.classList.add('error');
            expect(css(spinner).visibility).toBe('hidden');
            expect(spinner.offsetTop + box.offsetTop).toBe(before);
            return [before, css(overlay).backgroundColor, css(box).backgroundColor, css(box).padding,
                css(spinner).borderTopColor, css(spinner).borderRightColor];
        }));
        expect(appearances[0]).toEqual(appearances[1]);
        expect(appearances[0]).toEqual(appearances[2]);
    });
});
