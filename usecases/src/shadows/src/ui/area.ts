import type { ShadowsApp } from '../app';
import type { Controls } from './controls';
import type { Workspace } from './workspace';
import type { SourceAttributionResult } from '../compute-attribution';
import type { ShadowsView } from './view';

export function formatArea(areaM2: number): string {
    return areaM2 >= 10_000 ? `${(areaM2 / 10_000).toFixed(2)} ha` : `${Math.round(areaM2).toLocaleString()} m²`;
}

export function bindArea(app: ShadowsApp, controls: Controls, workspace: Workspace, view: ShadowsView) {
    const { clearRoi, ruleButtons, attributionSection, attributionList } = controls;
    const events = new AbortController();
    for (const button of ruleButtons) {
        button.addEventListener('click', () => {
            const rule = button.dataset.rule === 'nearest' ? 'nearest' : 'overlap';
            if (rule !== view.value.rule) view.update({ rule, attr: false, impact: false });
        }, { signal: events.signal });
    }
    function syncRule() {
        for (const button of ruleButtons) button.setAttribute('aria-pressed', String(button.dataset.rule === view.value.rule));
    }
    syncRule();
    const off = view.onChange(syncRule);

    const renderAttribution = (res: SourceAttributionResult) => {
        workspace.setAttribution(res);
        attributionSection.hidden = false;
        attributionList.replaceChildren();
        if (!res.contributions.length) {
            const empty = document.createElement('p');
            empty.className = 'autk-note';
            empty.textContent = 'No casting buildings in this window.';
            attributionList.appendChild(empty);
            return;
        }
        const maxArea = res.contributions[0].weightedAreaM2 || 1;
        for (const item of res.contributions.slice(0, 8)) {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'autk-btn attribution-row';
            const pctWidth = Math.max(4, Math.round((item.weightedAreaM2 / maxArea) * 100));
            const idSpan = document.createElement('span');
            idSpan.textContent = `#${item.sourceId}`;
            const track = document.createElement('div');
            track.className = 'attribution-bar-track';
            const fill = document.createElement('div');
            fill.className = 'attribution-bar-fill';
            fill.style.width = `${pctWidth}%`;
            track.appendChild(fill);
            const valSpan = document.createElement('span');
            valSpan.className = 'attribution-val';
            valSpan.textContent = formatArea(item.weightedAreaM2);
            btn.append(idSpan, track, valSpan);
            btn.addEventListener('click', () => app.highlightBuildingSource(item.sourceId));
            attributionList.appendChild(btn);
        }
    };

    function clearAttribution() {
        workspace.setAttribution(undefined);
        attributionSection.hidden = true;
        attributionList.replaceChildren();
    }

    function setAreaReady(hasRoi: boolean) {
        controls.drawPoly.textContent = hasRoi ? 'Redraw area' : 'Draw polygon';
        controls.drawPoly.classList.toggle('autk-btn-primary', !hasRoi);
        clearRoi.disabled = !hasRoi;
        controls.setReady('runAttribution', hasRoi);
        if (!hasRoi) {
            clearAttribution();
            app.highlightBuildingSource(null);
        }
    }

    return {
        renderAttribution, clearAttribution, setAreaReady,
        dispose() {
            events.abort();
            off();
        },
    };
}
