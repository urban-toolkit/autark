import type { ShadowsApp } from '../app';
import type { Controls } from './controls';
import { createMassingEditor, defaultMassingBlocks, totalMassingHeight } from '../../../shared/building-massing';
import type { BuildingEdit, ScenarioDiffMetrics } from '../scenario';
import type { Workspace } from './workspace';
import { formatArea, renderKpiTiles } from './area';

export function formatEditChipLabel(edit: BuildingEdit): string {
    if (edit.kind === 'add') return `+ Added ${edit.heightMeters}m`;
    if (edit.kind === 'demolish') return `− Demolished #${edit.sourceId}`;
    return `↕ #${edit.sourceId} → ${edit.heightMeters}m`;
}

export function renderEditChips(container: HTMLElement, edits: readonly BuildingEdit[]): void {
    container.hidden = edits.length === 0;
    container.replaceChildren(
        ...edits.map((edit) => {
            const chip = document.createElement('span');
            chip.className = 'edit-chip';
            chip.textContent = formatEditChipLabel(edit);
            return chip;
        }),
    );
}

export function bindScenario(app: ShadowsApp, controls: Controls, workspace: Workspace) {
    const { showHint, clearMapTools } = workspace;
    const {
        displayPopover,
        newBuildingCard,
        scenarioBlocksHost,
        addScenarioBlock,
        addVacantLot,
        pickBuilding,
        selectedBuildingActions,
        selectedBuildingId,
        selectedBuildingHeight,
        demolishSelected,
        replaceSelected,
        scenarioEditsList,
        resetScenario,
        scenarioStatus,
        scenarioMetrics,
    } = controls;
    const scenarioMassing = createMassingEditor(
        scenarioBlocksHost,
        addScenarioBlock,
        defaultMassingBlocks(80),
        () => {},
    );
    // Scenario actions
    const renderScenarioDiff = (diff: ScenarioDiffMetrics) => {
        const sign = diff.netAreaDeltaM2 >= 0 ? '+' : '−';
        renderKpiTiles(scenarioMetrics, [
            {
                label: 'Net change',
                value: `${sign}${formatArea(Math.abs(diff.netAreaDeltaM2))}`,
                tone: diff.netAreaDeltaM2 > 0 ? 'loss' : diff.netAreaDeltaM2 < 0 ? 'gain' : undefined,
            },
            { label: 'Added shadow', value: `+${formatArea(diff.addedAreaM2)}`, tone: 'loss' },
            { label: 'Removed shadow', value: `−${formatArea(diff.removedAreaM2)}`, tone: 'gain' },
            {
                label: '>30 / >60 min/day',
                value: `${formatArea(diff.affectedOver30MinM2)} / ${formatArea(diff.affectedOver60MinM2)}`,
            },
        ]);

        workspace.syncImpactRangeBounds(diff);
        displayPopover.hidden = false;
        scenarioStatus.textContent =
            'Red = added shadow · Blue = removed shadow. Use the color range sliders to scale each independently.';
    };

    addVacantLot.addEventListener('click', () => {
        const togglingOff = addVacantLot.getAttribute('aria-pressed') === 'true';
        clearMapTools();
        if (!togglingOff) {
            const blocks = scenarioMassing.readBlocks();
            const h = Math.round(totalMassingHeight(blocks));
            addVacantLot.setAttribute('aria-pressed', 'true');
            app.startVacantLotDraw(blocks);
            showHint(
                `Draw footprint for ${h} m building (${blocks.length} ${blocks.length === 1 ? 'block' : 'blocks'}) · double-click or Enter to place`,
            );
        }
    });

    pickBuilding.addEventListener('click', () => {
        const togglingOff = pickBuilding.getAttribute('aria-pressed') === 'true';
        clearMapTools();
        if (!togglingOff) {
            pickBuilding.setAttribute('aria-pressed', 'true');
            app.setBuildingEditPickMode(true);
            showHint('Click any 3D building on the map to change its height or demolish it');
        }
    });

    demolishSelected.addEventListener('click', () => {
        const id = app.getSelectedBuildingSourceId();
        if (!id) return;
        clearMapTools();
        app.addScenarioEdit({ kind: 'demolish', sourceId: id });
        showHint(
            'Building demolished. Define blocks and click Draw footprint to place a new building, or compare impact.',
        );
    });

    replaceSelected.addEventListener('click', () => {
        const id = app.getSelectedBuildingSourceId();
        if (!id) return;
        const heightMeters = Math.max(1, Math.min(1000, Math.round(Number(selectedBuildingHeight.value) || 80)));
        selectedBuildingHeight.value = String(heightMeters);
        clearMapTools();
        app.addScenarioEdit({
            kind: 'replace',
            sourceId: id,
            heightMeters,
        });
    });

    resetScenario.addEventListener('click', () => {
        clearMapTools();
        app.resetScenarioEdits();
    });

    function renderEdits(edits: readonly BuildingEdit[], selectedSourceId: string | null) {
        addVacantLot.setAttribute('aria-pressed', 'false');
        if (!selectedSourceId) showHint(null);
        selectedBuildingActions.hidden = !selectedSourceId;
        if (selectedSourceId) {
            selectedBuildingId.textContent = `#${selectedSourceId}`;
            const currentHeight = app.getSelectedBuildingHeight();
            if (currentHeight !== null) selectedBuildingHeight.value = String(currentHeight);
        }
        const hasDemolished = edits.some((edit) => edit.kind === 'demolish');
        newBuildingCard.hidden = !hasDemolished;
        resetScenario.disabled = edits.length === 0;
        renderEditChips(scenarioEditsList, edits);
        scenarioStatus.textContent = edits.length
            ? `${edits.length} edit${edits.length === 1 ? '' : 's'} ready to compare against baseline.`
            : '0 edits on baseline.';
    }
    return { renderEdits, renderScenarioDiff };
}
