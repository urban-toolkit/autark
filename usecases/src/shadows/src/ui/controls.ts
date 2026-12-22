import { createBuildingEditor } from '../../../shared/building-editor';

// Resolve the page markup once. Panel bindings share the same elements.
export function readControls() {
    const buildingEditor = document.getElementById('buildingEditor')!;
    const editor = createBuildingEditor(buildingEditor);
    const controls = {
        // Top bar: pure mode switcher (Explore · Area · Scenario) & utility pills
        modeExplore: document.querySelector<HTMLButtonElement>('#modeExplore')!,
        modeArea: document.querySelector<HTMLButtonElement>('#modeArea')!,
        modeScenario: document.querySelector<HTMLButtonElement>('#modeScenario')!,
        displayPanel: document.querySelector<HTMLElement>('#displayPanel')!,

        // Analysis inspector
        inspectorDrawer: document.querySelector<HTMLElement>('#inspectorDrawer')!,
        closeInspector: document.querySelector<HTMLButtonElement>('#closeInspector')!,
        areaView: document.querySelector<HTMLElement>('#areaView')!,
        scenarioView: document.querySelector<HTMLElement>('#scenarioView')!,

        // Floating hints & progress banner
        drawHint: document.querySelector<HTMLElement>('#drawHint')!,
        computeBanner: document.querySelector<HTMLElement>('#computeBanner')!,
        computeBannerText: document.querySelector<HTMLElement>('#computeBannerText')!,
        cancel: document.querySelector<HTMLButtonElement>('#cancelShadow')!,

        // Period settings and run controls
        periodPreset: document.querySelector<HTMLSelectElement>('#periodPreset')!,
        days: document.querySelector<HTMLInputElement>('#shadowDays')!,
        windowPreset: document.querySelector<HTMLSelectElement>('#windowPreset')!,
        startTime: document.querySelector<HTMLInputElement>('#startTime')!,
        hours: document.querySelector<HTMLInputElement>('#shadowHours')!,
        metricButtons: Array.from(document.querySelectorAll<HTMLButtonElement>('#metricSegmented button')),
        compute: document.querySelector<HTMLButtonElement>('#computeInstant')!,

        // Map legend
        displayMin: document.querySelector<HTMLInputElement>('#displayMin')!,
        displayMax: document.querySelector<HTMLInputElement>('#displayMax')!,
        displayMinCaption: document.querySelector<HTMLElement>('#displayMinCaption')!,
        displayMinLabel: document.querySelector<HTMLElement>('#displayMinLabel')!,
        displayMaxCaption: document.querySelector<HTMLElement>('#displayMaxCaption')!,
        displayMaxLabel: document.querySelector<HTMLElement>('#displayMaxLabel')!,

        // Area view controls (inside Inspector)
        drawPoly: document.querySelector<HTMLButtonElement>('#drawRoiPoly')!,
        clearRoi: document.querySelector<HTMLButtonElement>('#clearRoi')!,
        status: document.querySelector<HTMLElement>('#instantStatus')!,
        ruleButtons: Array.from(document.querySelectorAll<HTMLButtonElement>('#contributionSegmented button')),
        runAttribution: document.querySelector<HTMLButtonElement>('#runAttribution')!,
        attributionSection: document.querySelector<HTMLElement>('#attributionSection')!,
        attributionList: document.querySelector<HTMLElement>('#attributionList')!,

        // Scenario view controls (inside Inspector)
        buildingEditor, editor, addVacantLot: editor.draw,
        proposal: document.querySelector<HTMLDetailsElement>('#proposal details')!,
        editPrompt: document.getElementById('editPrompt')!,
        scenarioEditsList: document.querySelector<HTMLElement>('#scenarioEditsList')!,
        resetScenario: document.querySelector<HTMLButtonElement>('#resetScenario')!,
        compareScenario: document.querySelector<HTMLButtonElement>('#compareScenario')!,
        scenarioStatus: document.querySelector<HTMLElement>('#scenarioStatus')!,
        scenarioMetrics: document.querySelector<HTMLElement>('#scenarioMetrics')!,

        // Monthly tab
        toggleWeights: document.querySelector<HTMLElement>('#toggleWeights')!,
        weightsDrawer: document.querySelector<HTMLDetailsElement>('#weightsDrawer')!,
        runMonthly: document.querySelector<HTMLButtonElement>('#runMonthly')!,
        monthlyStatus: document.querySelector<HTMLElement>('#monthlyStatus')!,
        areaHost: document.querySelector<HTMLElement>('#areaChartHost')!,
        scoreHost: document.querySelector<HTMLElement>('#scoreChartHost')!,
        weightsGrid: document.querySelector<HTMLElement>('#monthlyWeightsGrid')!,
    };

    // Keep prerequisites up to date even while another calculation blocks all run buttons.
    const actions = {
        compute: controls.compute,
        modeScenario: controls.modeScenario,
        runAttribution: controls.runAttribution,
        compareScenario: controls.compareScenario,
        runMonthly: controls.runMonthly,
    };
    const unavailable = new Set(Object.values(actions).filter(button => button.disabled));
    let busy = false;
    return {
        ...controls,
        setReady(action: keyof typeof actions, ready: boolean) {
            const button = actions[action];
            if (ready) unavailable.delete(button);
            else unavailable.add(button);
            button.disabled = busy || !ready;
        },
        setBusy(value: boolean) {
            busy = value;
            for (const button of controls.ruleButtons) button.disabled = busy;
            for (const button of Object.values(actions)) button.disabled = busy || unavailable.has(button);
        },
    };
}

export type Controls = ReturnType<typeof readControls>;
