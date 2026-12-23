import { iconButton, resultSummary, rowAction } from '@urban-toolkit/autk-ui/dom';
import type { ShadowsApp } from '../app';
import type { Controls } from './controls';
import { defaultMassingBlocks, totalMassingHeight } from '../../../shared/building-massing';
import type { BuildingEdit, ScenarioDiffMetrics } from '../scenario';
import type { Workspace } from './workspace';
import { formatArea } from './area';

function describeEdit(edit: BuildingEdit) {
    if (edit.kind === 'demolish') return 'Demolished';
    if (edit.kind === 'replace') return `Height → ${edit.heightMeters} m`;
    const blocks = edit.blocks?.length ?? 1;
    const label = edit.kind === 'add' ? 'Added' : 'Rebuilt';
    return `${label} · ${edit.heightMeters} m` + (blocks > 1 ? ` · ${blocks} blocks` : '');
}

export function bindScenario(app: ShadowsApp, controls: Controls, workspace: Workspace) {
    const {
        buildingEditor, editor, addVacantLot,
        proposal, editPrompt, scenarioEditsList, resetScenario, scenarioStatus, scenarioMetrics,
    } = controls;
    let activeDesign: Extract<BuildingEdit, { footprint: unknown }> | undefined;
    const { close: closeBuilding, apply: applyDesign, heightInput: selectedBuildingHeight, replaceSelected, readDesign } = editor;

    const renderScenarioDiff = (diff: ScenarioDiffMetrics, local: boolean) => {
        const delta = diff.netAreaDeltaM2;
        const change = {
            label: local ? 'Change in shade · selected area' : 'Change in shade',
            value: (delta > 0 ? '+' : delta < 0 ? '−' : '') + formatArea(Math.abs(delta)),
        };
        const result = resultSummary({
            ...change,
            supporting: [
                { label: 'Added', value: formatArea(diff.addedAreaM2) },
                { label: 'Removed', value: formatArea(diff.removedAreaM2) },
            ],
        });
        controls.setReady('compareScenario', false);
        proposal.open = false;
        scenarioMetrics.hidden = false;
        scenarioMetrics.replaceChildren(result.element);
        workspace.syncImpactRangeBounds(diff);
        scenarioStatus.textContent = '';
    };

    addVacantLot.addEventListener('click', () => {
        if (addVacantLot.getAttribute('aria-pressed') === 'true') return workspace.finishTool();
        const blocks = readDesign();
        if (!blocks) return;
        app.startVacantLotDraw(blocks);
        addVacantLot.setAttribute('aria-pressed', 'true');
        workspace.makeRoomForMap();
        workspace.showHint('Draw on the outlined site.');
    });

    function dismiss() {
        workspace.clearMapTools();
        app.selectBuilding(null);
        proposal.querySelector('summary')!.focus();
    }
    closeBuilding.addEventListener('click', dismiss);
    function demolish() {
        const sourceId = app.getSelectedBuildingSourceId();
        if (sourceId) app.addScenarioEdit({ kind: 'demolish', sourceId });
    }
    editor.demolish.addEventListener('click', demolish);
    editor.clear.addEventListener('click', demolish);
    applyDesign.addEventListener('click', () => {
        const blocks = readDesign();
        if (!activeDesign || !blocks) return;
        try {
            app.addScenarioEdit({ ...activeDesign, blocks, heightMeters: totalMassingHeight(blocks) });
        } catch (error) {
            workspace.reportError(error);
        }
    });
    replaceSelected.addEventListener('click', () => {
        const sourceId = app.getSelectedBuildingSourceId();
        if (!sourceId || !selectedBuildingHeight.reportValidity()) return;
        app.addScenarioEdit({ kind: 'replace', sourceId, heightMeters: selectedBuildingHeight.valueAsNumber });
    });

    resetScenario.addEventListener('click', () => {
        workspace.clearMapTools();
        app.resetScenarioEdits();
    });

    function renderEdits(edits: readonly BuildingEdit[], selected: string | null, changed: boolean) {
        workspace.clearError();
        scenarioStatus.textContent = '';
        const target = edits.find(edit => edit.sourceId === selected);
        activeDesign = target && 'footprint' in target ? target : undefined;
        if (!selected) buildingEditor.hidden = true;
        else if (target?.kind === 'demolish') editor.show(selected, { kind: 'vacant' });
        else if (activeDesign) editor.show(selected, {
            kind: 'built', blocks: activeDesign.blocks ?? defaultMassingBlocks(activeDesign.heightMeters),
        });
        else editor.show(selected, { kind: 'existing', height: app.getSelectedBuildingHeight() });

        resetScenario.disabled = !edits.length;
        controls.setReady('compareScenario', edits.length > 0 && !!scenarioMetrics.hidden);
        if (changed) proposal.open = true;
        proposal.querySelector('summary')!.textContent = edits.length ? `Proposed changes (${edits.length})` : 'Proposed changes';
        editPrompt.hidden = !!edits.length;
        editPrompt.textContent = selected ? 'No changes yet.' : 'Select a building on the map.';
        scenarioEditsList.hidden = !edits.length;
        scenarioEditsList.replaceChildren(...edits.map(edit => {
            const row = document.createElement('div');
            row.className = 'autk-row';
            const id = edit.sourceId;
            const editAction = rowAction({
                label: '#' + id, detail: describeEdit(edit),
                onClick: () => {
                    workspace.clearMapTools();
                    app.selectBuilding(id);
                    closeBuilding.focus();
                },
            });
            editAction.element.setAttribute('aria-pressed', String(id === selected));
            const undo = iconButton({
                icon: '↶', label: 'Undo change to building #' + id, title: 'Undo change',
                onClick: () => {
                    workspace.clearMapTools();
                    app.removeScenarioEdit(id);
                    proposal.querySelector('summary')!.focus();
                },
            });
            row.append(editAction.element, undo.element);
            return row;
        }));
    }
    return { renderEdits, renderScenarioDiff };
}
