import type { RayFeature, RayHit } from '@urban-toolkit/autk-compute';
import { antenna, roof } from './sight-lines';

type Hit = (RayFeature & Pick<RayHit, 'distance' | 'position'>) | undefined;

// The horizontal scale follows the selected street. The height scale stays fixed.
export function drawProfile(distance: number, eye: number, hits: Hit[], columns: Hit[]) {
    const svg = document.querySelector<SVGSVGElement>('#profile')!;
    const ground = 166;
    const width = 194;
    const y = (meters: number) => ground - meters * 148 / antenna;
    const dx = width / columns.length;
    const skyline = ['', ''];
    for (const [i, column] of columns.entries()) {
        if (!column) continue;
        const highlighted = hits.some(hit => hit?.autkId === column.autkId);
        const top = y(column.position[2]);
        skyline[Number(highlighted)] += `M${8 + i * dx},${ground}V${top}h${dx + 0.2}V${ground}Z`;
    }
    const rays = [roof, antenna].map((height, i) => {
        const hit = hits[i];
        const fraction = hit ? hit.distance / Math.hypot(distance, height - eye) : 1;
        const stop = 8 + width * fraction;
        const top = y(height);
        const end = hit ? y(hit.position[2]) : top;
        return `<path d="M8,${y(eye)} L${stop},${end}" stroke="${hit ? '#b54b19' : '#08795b'}" stroke-width="1.7"/>
            ${hit ? `<path d="M${stop},${end} L202,${top}" stroke="#b54b19" stroke-dasharray="3 3"/>
            <circle cx="${stop}" cy="${end}" r="3" fill="#b54b19" stroke="white"/>` : ''}
            <circle cx="202" cy="${top}" r="3" fill="#3451b2"/>
            <text x="213" y="${top + 4}">${height} m</text>`;
    });
    svg.innerHTML = `<path d="M8,18H202 M8,${y(roof)}H202" stroke="#dddfe5" stroke-dasharray="2 4"/>
        <path d="${skyline[0]}" fill="#b6c3ce"/><path d="${skyline[1]}" fill="#ed7534"/>
        <path d="M197,166V${y(roof)}H207V166Z" fill="#3451b2" opacity=".75"/>
        <path d="M202,18V${y(roof)}" stroke="#3451b2" stroke-width="2"/>
        <path d="M6,166H209" stroke="#9aa5b2"/>
        ${rays.join('')}
        <circle cx="8" cy="${y(eye)}" r="4" fill="#3451b2" stroke="white"/>
        <text x="4" y="185">0 m</text>
        <text x="205" y="185" text-anchor="end">${Math.round(distance).toLocaleString('en-US')} m</text>`;
    svg.setAttribute('aria-label', `Street to tower, ${Math.round(distance)} m horizontally. ` +
        `Roof ${hits[0] ? 'blocked' : 'visible'}, antenna ${hits[1] ? 'blocked' : 'visible'}.`);
}
