import { bindGrid, bindWorkspace, type GridRegionController } from '@urban-toolkit/autk-ui/dom';
import { responsiveLegend } from '../shared/ui';

/** The two maps and all plots retain their hosts as the inspector changes edges. */
export function bindPulseLayout(host: HTMLElement) {
    const maps = host.querySelector<HTMLElement>('.maps-column')!;
    const [nyc, sf] = maps.querySelectorAll<HTMLElement>('.map-card');
    const legend = host.querySelector<HTMLElement>('#legendPanel')!;
    const setLegendMode = responsiveLegend(legend);
    const monitor = host.querySelector<HTMLElement>('.monitor-column')!;
    const header = host.parentElement!.querySelector<HTMLElement>('.brand-pill')!;
    const releasePage = bindGrid(host.parentElement!, {
        areas: ['title', 'workspace'],
        rows: ['auto', 'minmax(0, 1fr)'],
        regions: { title: header, workspace: host },
        gapPx: 0,
    });

    const workspace = bindWorkspace(host, {
        panels: {
            cities: { content: maps, desktop: 'background' },
            legend: { content: legend, desktop: 'bottom', mobile: 'pinned' },
            monitor: { content: monitor, desktop: 'right', mobile: 'inspector' },
        },
        desktop: {
            background: { minSize: 440 },
            bottom: { behavior: 'overlay', mount: sf },
            right: { label: 'Inspector', resizable: true, collapsible: true, minSize: 360 },
        },
        mobile: { below: 1121, inspector: { snapPoints: [0.4, 0.8] } },
        onModeChange: setLegendMode,
    });
    const inspector: GridRegionController = workspace.controller('monitor');
    // Keep selection tools usable in a short or landscape viewport.
    const stacked = { areas: ['nyc', 'sf'], rows: ['minmax(204px, 1fr)', 'minmax(204px, 1fr)'] };
    const releaseMaps = bindGrid(maps, {
        regions: { nyc, sf },
        ...stacked,
        responsive: [
            { below: 720, ...stacked },
            { heightBelow: 560, areas: ['nyc sf'], rows: ['minmax(204px, 1fr)'] },
        ],
    });
    const releaseMonitor = bindGrid(monitor, {
        regions: {
            explorer: monitor.querySelector<HTMLElement>('.explorer-card')!,
            beats: monitor.querySelector<HTMLElement>('.beats-card')!,
        },
        areas: ['explorer', 'beats'],
        rows: ['max-content', 'minmax(320px, 1fr)'],
    });
    function dispose() {
        releaseMonitor();
        releaseMaps();
        workspace.dispose();
        setLegendMode('desktop');
        releasePage();
    }
    return { inspector, dispose };
}
