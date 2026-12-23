import { choice, choices } from '@urban-toolkit/autk-ui';
import { bindCompactSelection, bindDrawer, bindGrid, bindResponsive, bindTabs, bindWorkspace } from '@urban-toolkit/autk-ui/dom';
import { responsiveLegend } from '../../../shared/ui';
import type { Controls } from './controls';
import type { ShadowsView } from './view';

/** The inspector's position and visibility are independent of the active map analysis. */
export function bindLayout(controls: Controls, view: ShadowsView, canDismiss: () => boolean) {
    const { inspectorDrawer, closeInspector } = controls;
    const host = document.getElementById('workspace')!;
    const stage = document.getElementById('app')!;
    const panel = document.getElementById('inspectorContent')!;
    const header = panel.querySelector('header')!;
    const titleSlot = document.getElementById('titleSlot')!;
    const brand = stage.querySelector<HTMLElement>('[data-brand]')!;
    const toggle = document.querySelector<HTMLButtonElement>('#toggleInspector')!;
    const legend = document.getElementById('legendPanel')!;
    const setLegendMode = responsiveLegend(legend);
    const releaseGrid = bindGrid(host.parentElement!, {
        areas: ['title', 'workspace'],
        rows: ['auto', '1fr'],
        regions: { title: titleSlot, workspace: host },
        gapPx: 0,
    });
    const releaseModes = bindCompactSelection(document.getElementById('modes')!, {
        container: stage, below: 801, label: 'Analysis mode',
    });

    let mobile = false;
    let desktopOpen = true;
    const drawer = bindDrawer({
        element: inspectorDrawer, closeButton: closeInspector, trigger: toggle, open: desktopOpen,
        resizable: true, escape: canDismiss,
        sizeKey: 'shadows.inspector.desktop',
        onOpenChange(open) { if (!mobile) desktopOpen = open; },
    });
    const workspace = bindWorkspace(host, {
        panels: {
            map: { content: stage, desktop: 'background' },
            legend: { content: legend, desktop: 'bottom', mobile: 'pinned' },
            analysis: { content: panel, desktop: 'right', mobile: 'inspector' },
        },
        desktop: {
            right: { behavior: 'overlay', mount: inspectorDrawer },
            bottom: { behavior: 'overlay', mount: stage },
        },
        mobile: {
            below: 961,
            background: { minSize: 72 },
            inspector: {
                minSize: 160,
                sizeKey: 'shadows.inspector.mobile',
                initiallyCollapsed: !view.value.monthly && view.value.mode === 'explore',
            },
        },
        escape: canDismiss,
        onModeChange(mode) {
            mobile = mode === 'mobile';
            (mobile ? titleSlot : stage).prepend(brand);
            toggle.hidden = header.hidden = mobile;
            drawer.setOpen(!mobile && desktopOpen);
            setLegendMode(mode);
        },
    });

    // Keep error messages clear of the desktop inspector.
    const releaseOverlays = bindResponsive(stage, () => {
        const open = !mobile && drawer.isOpen();
        stage.style.setProperty('--inspector-inset', open ? inspectorDrawer.offsetWidth + 10 + 'px' : '0px');
    }, [inspectorDrawer]);

    const tabs = choices({ tab: choice(['analysis', 'monthly'], view.value.monthly ? 'monthly' : 'analysis') });
    const buttons = { analysis: 'analysisTab', monthly: 'toggleMonthly' };
    const releaseTabs = bindTabs(tabs, 'tab', {
        tablist: document.getElementById('inspectorTabs')!,
        label: 'Inspector views',
        tab: key => ({
            button: document.querySelector<HTMLButtonElement>('#' + buttons[key])!,
            panel: document.getElementById(key + 'Panel')!,
        }),
    });
    const offTab = tabs.onChange(({ tab }) => {
        // Older links store Monthly as a flag, independent of City, Local or Impact.
        if (view.value.monthly !== (tab === 'monthly')) view.set('monthly', tab === 'monthly');
    });
    function open() {
        if (mobile) workspace.expand('inspector');
        else drawer.setOpen(true);
    }
    function showAnalysis() {
        tabs.set('tab', 'analysis');
        open();
        document.getElementById('analysisPanel')!.scrollTop = 0;
    }
    return {
        showAnalysis,
        showMonthly(active: boolean) {
            if (active) {
                tabs.set('tab', 'monthly');
                open();
            } else if (tabs.value.tab === 'monthly') tabs.set('tab', 'analysis');
        },
        makeRoomForMap() { if (mobile) workspace.collapse('inspector'); },
        dispose() {
            offTab();
            releaseTabs();
            releaseOverlays();
            stage.style.removeProperty('--inspector-inset');
            workspace.dispose();
            drawer.dispose();
            setLegendMode('desktop');
            releaseModes();
            stage.prepend(brand);
            releaseGrid();
        },
    };
}
