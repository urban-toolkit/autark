// Resolve the page markup once. Panel bindings share the same elements.
export function readControls() {
    return {
        // Top bar: pure mode switcher (Explore · Area · Scenario) & utility pills
        modeExplore: document.querySelector<HTMLButtonElement>('#modeExplore')!,
        modeArea: document.querySelector<HTMLButtonElement>('#modeArea')!,
        modeScenario: document.querySelector<HTMLButtonElement>('#modeScenario')!,
        displayPopover: document.querySelector<HTMLElement>('#displayPopover')!,
        toggleMonthly: document.querySelector<HTMLButtonElement>('#toggleMonthly')!,

        // Inspector & separate Monthly panel
        inspectorDrawer: document.querySelector<HTMLElement>('#inspectorDrawer')!,
        drawerTitle: document.querySelector<HTMLElement>('#drawerTitle')!,
        closeInspector: document.querySelector<HTMLButtonElement>('#closeInspector')!,
        areaView: document.querySelector<HTMLElement>('#areaView')!,
        scenarioView: document.querySelector<HTMLElement>('#scenarioView')!,
        monthlyPanel: document.querySelector<HTMLElement>('#monthlyPanel')!,
        closeMonthly: document.querySelector<HTMLButtonElement>('#closeMonthly')!,

        // Floating hints & progress banner
        drawHint: document.querySelector<HTMLElement>('#drawHint')!,
        computeBanner: document.querySelector<HTMLElement>('#computeBanner')!,
        computeBannerText: document.querySelector<HTMLElement>('#computeBannerText')!,
        cancel: document.querySelector<HTMLButtonElement>('#cancelShadow')!,

        // Bottom solar time dock (3 separated parts: Dates · Hours · Metric + Run)
        periodPreset: document.querySelector<HTMLSelectElement>('#periodPreset')!,
        days: document.querySelector<HTMLInputElement>('#shadowDays')!,
        windowPreset: document.querySelector<HTMLSelectElement>('#windowPreset')!,
        startTime: document.querySelector<HTMLInputElement>('#startTime')!,
        hours: document.querySelector<HTMLInputElement>('#shadowHours')!,
        metric: document.querySelector<HTMLSelectElement>('#shadowMetric')!,
        metricButtons: Array.from(document.querySelectorAll<HTMLButtonElement>('#metricSegmented button')),
        compute: document.querySelector<HTMLButtonElement>('#computeInstant')!,

        // Display range sliders (in top-right Display popover)
        displayMin: document.querySelector<HTMLInputElement>('#displayMin')!,
        displayMax: document.querySelector<HTMLInputElement>('#displayMax')!,
        displayMinCaption: document.querySelector<HTMLElement>('#displayMinCaption')!,
        displayMinLabel: document.querySelector<HTMLElement>('#displayMinLabel')!,
        displayMaxCaption: document.querySelector<HTMLElement>('#displayMaxCaption')!,
        displayMaxLabel: document.querySelector<HTMLElement>('#displayMaxLabel')!,

        // Area view controls (inside Inspector)
        drawPoly: document.querySelector<HTMLButtonElement>('#drawRoiPoly')!,
        clearRoi: document.querySelector<HTMLButtonElement>('#clearRoi')!,
        metricsBox: document.querySelector<HTMLElement>('#roiMetrics')!,
        status: document.querySelector<HTMLElement>('#instantStatus')!,
        attributionSection: document.querySelector<HTMLElement>('#attributionSection')!,
        attributionRule: document.querySelector<HTMLSelectElement>('#attributionRule')!,
        runAttribution: document.querySelector<HTMLButtonElement>('#runAttribution')!,
        attributionList: document.querySelector<HTMLElement>('#attributionList')!,

        // Scenario view controls (inside Inspector)
        newBuildingCard: document.querySelector<HTMLElement>('#newBuildingCard')!,
        scenarioBlocksHost: document.querySelector<HTMLElement>('#scenarioBlocks')!,
        addScenarioBlock: document.querySelector<HTMLButtonElement>('#addScenarioBlock')!,
        addVacantLot: document.querySelector<HTMLButtonElement>('#addVacantLot')!,
        pickBuilding: document.querySelector<HTMLButtonElement>('#pickBuilding')!,
        selectedBuildingActions: document.querySelector<HTMLElement>('#selectedBuildingActions')!,
        selectedBuildingId: document.querySelector<HTMLElement>('#selectedBuildingId')!,
        selectedBuildingHeight: document.querySelector<HTMLInputElement>('#selectedBuildingHeight')!,
        demolishSelected: document.querySelector<HTMLButtonElement>('#demolishSelected')!,
        replaceSelected: document.querySelector<HTMLButtonElement>('#replaceSelected')!,
        scenarioEditsList: document.querySelector<HTMLElement>('#scenarioEditsList')!,
        resetScenario: document.querySelector<HTMLButtonElement>('#resetScenario')!,
        compareScenario: document.querySelector<HTMLButtonElement>('#compareScenario')!,
        scenarioStatus: document.querySelector<HTMLElement>('#scenarioStatus')!,
        scenarioMetrics: document.querySelector<HTMLElement>('#scenarioMetrics')!,

        // Separate Monthly panel controls
        toggleWeights: document.querySelector<HTMLButtonElement>('#toggleWeights')!,
        weightsDrawer: document.querySelector<HTMLElement>('#weightsDrawer')!,
        runMonthly: document.querySelector<HTMLButtonElement>('#runMonthly')!,
        monthlyStatus: document.querySelector<HTMLElement>('#monthlyStatus')!,
        areaHost: document.querySelector<HTMLElement>('#areaChartHost')!,
        scoreHost: document.querySelector<HTMLElement>('#scoreChartHost')!,
        weightsGrid: document.querySelector<HTMLElement>('#monthlyWeightsGrid')!,
    };
}

export type Controls = ReturnType<typeof readControls>;
