import type { ShadowsApp } from '../app';
import type { Controls } from './controls';
import type { SourceAttributionResult } from '../compute-attribution';
import type { RoiMetrics } from '../metrics';

export function formatArea(areaM2: number): string {
    return areaM2 >= 10_000 ? `${(areaM2 / 10_000).toFixed(2)} ha` : `${Math.round(areaM2).toLocaleString()} m²`;
}

export function renderKpiTiles(
    container: HTMLElement,
    tiles: Array<{ label: string; value: string; tone?: 'loss' | 'gain' }>,
): void {
    container.hidden = false;
    container.innerHTML = tiles
        .map(
            (t) =>
                `<div class="kpi-tile${t.tone ? ` ${t.tone}` : ''}"><span>${t.label}</span><strong>${t.value}</strong></div>`,
        )
        .join('');
}

function renderMetricsBox(box: HTMLElement, metrics: RoiMetrics | null): void {
    if (!metrics) {
        box.hidden = true;
        box.innerHTML = '';
        return;
    }
    renderKpiTiles(box, [
        { label: 'Area', value: formatArea(metrics.totalAreaM2) },
        {
            label: metrics.mode === 'instant' ? 'Shadowed' : 'Weighted shadow',
            value: `${formatArea(metrics.shadowedAreaM2)} (${(metrics.shadowFraction * 100).toFixed(1)}%)`,
        },
        {
            label: metrics.mode === 'instant' ? 'Mean occupancy' : 'Mean duration',
            value:
                metrics.mode === 'instant'
                    ? `${(metrics.meanValue * 100).toFixed(1)}%`
                    : `${metrics.meanValue.toFixed(1)} min`,
        },
        {
            label: metrics.mode === 'instant' ? 'Max occupancy' : 'Max duration',
            value:
                metrics.mode === 'instant'
                    ? `${(metrics.maxValue * 100).toFixed(0)}%`
                    : `${metrics.maxValue.toFixed(1)} min`,
        },
    ]);
}

export function bindArea(app: ShadowsApp, controls: Controls) {
    const { displayPopover, drawPoly, clearRoi, metricsBox, attributionSection, attributionList } = controls;
    // Attribution rendering
    const renderAttribution = (res: SourceAttributionResult) => {
        attributionList.hidden = false;
        attributionList.innerHTML = '';
        const note = document.createElement('div');
        note.className = 'attribution-rule-note';
        const sumPct =
            res.unionShadowedAreaM2 > 0
                ? `${((res.sumAttributedAreaM2 / res.unionShadowedAreaM2) * 100).toFixed(0)}% of union`
                : '0%';
        note.textContent = `${res.contributions.length} buildings · ${sumPct}`;
        attributionList.appendChild(note);
        if (!res.contributions.length) {
            const empty = document.createElement('p');
            empty.className = 'muted-note';
            empty.textContent = 'No casting buildings in this window.';
            attributionList.appendChild(empty);
            return;
        }
        const maxArea = res.contributions[0].weightedAreaM2 || 1;
        for (const item of res.contributions.slice(0, 8)) {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'attribution-row';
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
        attributionList.hidden = true;
        attributionList.replaceChildren();
    }

    function renderMetrics(metrics: RoiMetrics | null, hasRoi: boolean) {
        drawPoly.setAttribute('aria-pressed', 'false');
        clearRoi.disabled = !hasRoi;
        attributionSection.hidden = !hasRoi;
        if (!hasRoi) {
            clearAttribution();
            app.highlightBuildingSource(null);
        }
        renderMetricsBox(metricsBox, metrics);
        displayPopover.hidden = metrics === null;
    }
    function clearMetrics() {
        renderMetricsBox(metricsBox, null);
        displayPopover.hidden = true;
        clearAttribution();
    }
    return { renderAttribution, clearAttribution, renderMetrics, clearMetrics };
}
