import type { UrbaneApp } from './app';
import { SCORE_FIELD, SKY_EXPOSURE_FIELD } from './compute';
import { buildingId, defaultBlocks, PROPOSAL_USES } from './impact';
import type { ImpactView, ProposalBlock, ProposalUse } from './impact';

export function initUi(app: UrbaneApp): void {
    const query = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
    const levelButton = query<HTMLButtonElement>('levelBtn');
    const backButton = query<HTMLButtonElement>('backBtn');
    const proposalButton = query<HTMLButtonElement>('proposalBtn');
    const steps = [backButton, levelButton, proposalButton];
    const panels = { table: query('tablePanel'), design: query('designPanel'), impact: query('impactPanel') };
    const scoreMenu = query<HTMLDetailsElement>('scoreMenu');
    const impactContext = query('impactContext');
    const impactMetrics = query('impactMetrics');
    const buildingLoader = query('buildingsLoading');
    const buildingLoaderStatus = query('buildingsLoadingStatus');
    const dock: keyof typeof panels = 'table';
    const clearButton = query<HTMLButtonElement>('clearSelection');
    const expandChart = query<HTMLButtonElement>('expandCompare');
    const thematic = query<HTMLSelectElement>('thematicSelect');
    const basemap = query<HTMLInputElement>('showBasemap');
    const scoreStatus = query('scoreStatus');
    const proposalUse = query<HTMLSelectElement>('proposalUse');
    const applyWeights = query<HTMLButtonElement>('weightsCompute');
    scoreMenu.addEventListener('click', event => {
        const target = event.target;
        if (target instanceof Element && target.closest('button') !== applyWeights) event.stopPropagation();
    });
    const computeImpact = query<HTMLButtonElement>('computeImpact');
    const viewButtons = [...query('impactViews').querySelectorAll<HTMLButtonElement>('button')];
    const status = query('operationStatus');
    const datasets = app.datasets.map(dataset => ({ value: `sjoin.count.${dataset}`, label: dataset.replace(/_/g, ' ') }));
    const indicators = [{ value: SCORE_FIELD, label: 'Score' }, ...datasets, { value: SKY_EXPOSURE_FIELD, label: 'Sky exposure' }];
    thematic.add(new Option('None', 'none'));
    for (const { value, label } of indicators) thematic.add(new Option(label, value));
    thematic.addEventListener('change', () => void act(() => app.updateThematic(thematic.value)));
    const applyBasemap = () => void act(() => {
        try { app.setBasemap(basemap.checked); }
        catch (error) {
            basemap.checked = false;
            throw error;
        }
    });
    basemap.addEventListener('change', applyBasemap);

    const sliders = [...app.weights, app.skyExposureWeight].map((value, index) => {
        const name = [...datasets.map(dataset => dataset.label), 'Sky exposure'][index];
        const row = document.createElement('label');
        row.className = 'weight-row';
        const caption = document.createElement('span');
        caption.textContent = name;
        const slider = document.createElement('input');
        slider.type = 'range';
        slider.min = '0';
        slider.max = '1';
        slider.step = '0.01';
        slider.value = String(value);
        slider.setAttribute('aria-label', name);
        const amount = document.createElement('span');
        amount.textContent = value.toFixed(2);
        slider.addEventListener('input', () => {
            const remaining = Math.max(0, 1 - sliders.reduce((sum, item) => sum + (item === slider ? 0 : Number(item.value)), 0));
            slider.value = String(Math.min(Number(slider.value), Number(remaining.toFixed(2))));
            amount.textContent = Number(slider.value).toFixed(2);
            scoreStatus.textContent = 'Not applied yet.';
        });
        row.append(caption, slider, amount);
        query('weightsSliders').appendChild(row);
        return slider;
    });

    const axes = indicators.map(({ value, label }) => {
        const row = document.createElement('label');
        const input = document.createElement('input');
        input.type = 'checkbox';
        input.value = value;
        input.checked = app.dimensions.includes(value);
        input.addEventListener('change', () => {
            const selected = axes.filter(axis => axis.checked).map(axis => axis.value);
            if (selected.length < 2) {
                input.checked = true;
                status.textContent = 'Keep at least two axes to compare indicators.';
                status.hidden = false;
            } else void act(() => app.setDimensions(selected));
        });
        row.append(input, label);
        query('axisChoices').appendChild(row);
        return input;
    });

    for (const [id, rule] of Object.entries(PROPOSAL_USES)) proposalUse.add(new Option(rule.label, id));
    proposalUse.value = 'mixedUse';
    const blockHost = query('proposalBlocks');
    const addBlock = query<HTMLButtonElement>('addBlock');
    const readBlocks = (): ProposalBlock[] => [...blockHost.querySelectorAll('fieldset')].map(row => ({
        use: row.querySelector('select')!.value as ProposalBlock['use'],
        stories: row.querySelector<HTMLInputElement>('[name="stories"]')!.valueAsNumber,
        floorHeight: row.querySelector<HTMLInputElement>('[name="floorHeight"]')!.valueAsNumber,
        width: row.querySelector<HTMLInputElement>('[name="width"]')?.valueAsNumber ?? 100,
        depth: row.querySelector<HTMLInputElement>('[name="depth"]')?.valueAsNumber ?? 100,
    }));
    function showBlocks(blocks: ProposalBlock[]): void {
        blockHost.replaceChildren();
        addBlock.disabled = blocks.length >= 6;
        blocks.forEach((block, i) => {
            const row = document.createElement('fieldset');
            const caption = document.createElement('legend');
            caption.textContent = i === 0 ? 'Base · original footprint' : `Block ${i + 1}`;
            const useLabel = document.createElement('label');
            useLabel.textContent = 'Use';
            const useMenu = document.createElement('select');
            const useHeights = { retail: 4.5, residential: 3.2, office: 4 };
            for (const use of Object.keys(useHeights)) useMenu.add(new Option(use[0].toUpperCase() + use.slice(1), use));
            useMenu.value = block.use;
            useLabel.append(useMenu);
            row.append(caption, useLabel);
            const inputs = [
                ['stories', 'Stories', 1, 100, 1], ['floorHeight', 'Floor height (m)', 2.5, 8, 0.1],
                ['width', 'Width (%)', 10, 100, 1], ['depth', 'Depth (%)', 10, 100, 1],
            ] as const;
            for (const [field, label, min, max, step] of inputs) {
                const plateDimension = field === 'width' || field === 'depth';
                if (i === 0 && plateDimension) continue;
                const container = document.createElement('label');
                container.textContent = label;
                const input = document.createElement('input');
                Object.assign(input, { type: 'number', name: field, min: String(min), max: String(max), step: String(step), value: String(block[field]), required: true });
                if (plateDimension) input.title = 'Percentage of the original footprint bounds, clipped to the block below';
                container.append(input);
                row.append(container);
                if (field === 'floorHeight') useMenu.addEventListener('change', () => { input.value = String(useHeights[useMenu.value as ProposalBlock['use']]); });
            }
            if (i > 0) {
                const remove = document.createElement('button');
                remove.type = 'button';
                remove.textContent = 'Remove';
                remove.setAttribute('aria-label', `Remove block ${i + 1}`);
                remove.addEventListener('click', () => showBlocks(readBlocks().filter((_, index) => index !== i)));
                row.append(remove);
            }
            blockHost.append(row);
        });
    }
    addBlock.addEventListener('click', () => {
        const blocks = readBlocks();
        const last = blocks[blocks.length - 1];
        if (last && blocks.length < 6) showBlocks([...blocks, { ...last, stories: 4, width: Math.max(10, last.width - 10), depth: Math.max(10, last.depth - 10) }]);
    });
    query<HTMLFormElement>('proposalForm').addEventListener('submit', event => {
        event.preventDefault();
        void act(() => app.updateProposal(proposalUse.value as ProposalUse, readBlocks()));
    });
    let busy = false;
    async function act(action: () => void | Promise<void>, lock = false): Promise<void> {
        if (busy) return;
        status.hidden = true;
        status.textContent = '';
        if (lock) {
            busy = true;
            refresh();
        }
        try { await action(); }
        catch (error) {
            status.textContent = error instanceof Error ? error.message : String(error);
            status.hidden = false;
        }
        finally {
            if (lock) busy = false;
            refresh();
        }
    }

    levelButton.addEventListener('click', () => void act(async () => {
        if (app.scenario) app.closeProposal();
        else if (app.currentLevel === 'neighborhoods') {
            buildingLoader.hidden = false;
            buildingLoaderStatus.textContent = 'Preparing buildings…';
            try {
                // Give the map overlay a paint before data preparation can occupy the main thread.
                await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
                await app.drillDown(thematic.value);
                buildingLoaderStatus.textContent = 'Buildings ready.';
            } catch (error) {
                buildingLoaderStatus.textContent = '';
                throw error;
            } finally {
                buildingLoader.hidden = true;
            }
        }
    }, true));
    backButton.addEventListener('click', () => void act(async () => {
        if (app.currentLevel !== 'neighborhoods') await app.drillUp(thematic.value);
    }, true));
    proposalButton.addEventListener('click', () => void act(() => {
        if (!app.scenario) {
            const use = proposalUse.value as ProposalUse;
            app.openProposal(use);
            showBlocks(defaultBlocks(use));
        }
    }, true));
    clearButton.addEventListener('click', () => app.clearSelection());
    expandChart.addEventListener('click', () => {
        const expanded = query('app').classList.toggle('compare-expanded');
        expandChart.textContent = expanded ? 'Compact' : 'Expand';
        expandChart.setAttribute('aria-pressed', String(expanded));
    });
    applyWeights.addEventListener('click', () => void act(async () => {
        scoreStatus.textContent = 'Recomputing score…';
        try {
            await app.updateWeights(sliders.map(slider => Number(slider.value)), thematic.value);
            scoreStatus.textContent = 'Score updated.';
            thematic.value = SCORE_FIELD;
            app.updateThematic(SCORE_FIELD);
        } catch (error) {
            scoreStatus.textContent = 'Score unchanged.';
            throw error;
        }
    }, true));
    proposalUse.addEventListener('change', () => void act(() => {
        const use = proposalUse.value as ProposalUse;
        const blocks = defaultBlocks(use);
        app.updateProposal(use, blocks);
        showBlocks(blocks);
    }));
    computeImpact.addEventListener('click', () => void act(() => app.runImpact()));
    for (const button of viewButtons) button.addEventListener('click', () => app.setImpactView(button.dataset.view as ImpactView));

    function refresh(): void {
        const scenario = app.scenario;
        const neighborhoods = app.currentLevel === 'neighborhoods';
        const ids = neighborhoods ? app.selectedNeighIds : app.selectedBuildingIds;
        const names = neighborhoods ? [] : app.neighborhoodNames;
        const area = names.length === 1 ? names[0] : names.length > 1 ? `${names.length} neighborhoods` : 'Manhattan';
        query('scope').textContent = area;
        query('scope').title = area;
        const current = scenario ? proposalButton : neighborhoods ? backButton : levelButton;
        for (const step of steps) {
            if (step === current) step.setAttribute('aria-current', 'step');
            else step.removeAttribute('aria-current');
        }
        backButton.disabled = busy;
        levelButton.disabled = busy || (neighborhoods && !ids.length);
        proposalButton.disabled = busy || (!scenario && (neighborhoods || ids.length !== 1));
        levelButton.title = neighborhoods ? 'Select neighborhoods, then explore their buildings' : 'Return to building exploration';
        proposalButton.title = scenario ? 'Show proposal controls' : 'Select one building to test a replacement';
        query('exploreTools').hidden = !!scenario;
        query('impactViews').hidden = !scenario;
        query('selectionStatus').textContent = `${ids.length.toLocaleString()} selected`;
        query('tableHint').textContent = scenario ? 'Building indicators · site fixed' : neighborhoods
            ? '' : '';
        clearButton.disabled = busy || !!scenario || !ids.length;
        thematic.disabled = busy || !!scenario;
        basemap.disabled = busy;
        for (const control of [applyWeights, expandChart, ...sliders, ...axes]) control.disabled = busy;
        scoreMenu.hidden = !!scenario;
        if (scenario) scoreMenu.open = false;
        for (const [id, panel] of Object.entries(panels)) panel.hidden = scenario ? id === 'table' : id !== dock;
        query('app').classList.toggle('impact-mode', !!scenario);
        impactContext.hidden = !scenario;
        impactMetrics.replaceChildren();
        for (const [label, count, kind] of [['Loss', scenario?.changes.filter(row => row.delta < -1e-8).length ?? 0, 'lost'], ['Gain', scenario?.changes.filter(row => row.delta > 1e-8).length ?? 0, 'gained'], ['Analyzed', scenario?.changes.length ?? 0, 'analyzed']] as const) {
            const metric = document.createElement('p');
            metric.className = kind;
            const value = document.createElement('strong');
            value.textContent = String(count);
            metric.append(value, label);
            impactMetrics.append(metric);
        }
        if (!scenario) return;
        proposalUse.value = scenario.use;

        const title = (id: string) => {
            const feature = scenario.context.features.find(row => buildingId(row) === id);
            const properties = feature?.properties ?? (id === scenario.siteId ? scenario.site.properties : undefined);
            return properties?.name || [properties?.['addr:housenumber'], properties?.['addr:street']].filter(Boolean).join(' ') || `Building ${id}`;
        };
        query('siteStatus').textContent = title(scenario.siteId);
        const stories = scenario.blocks.reduce((sum, block) => sum + block.stories, 0);
        const height = scenario.blocks.reduce((sum, block) => sum + block.stories * block.floorHeight, 0);
        query('modelDetails').textContent = `${scenario.blocks.length} ${scenario.blocks.length === 1 ? 'block' : 'blocks'} · ${stories} stories · ${height.toFixed(1)} m tall`;
        query('targetStatus').textContent = scenario.targetId ? `Target: ${title(scenario.targetId)}` : 'Double-click a target building';
        computeImpact.disabled = !scenario.targetId || scenario.running;
        for (const button of viewButtons) {
            button.disabled = button.dataset.view === 'difference' && !scenario.computed;
            button.setAttribute('aria-pressed', String(button.dataset.view === scenario.view));
        }
        const changes = scenario.changes.filter(row => Math.abs(row.delta) > 1e-8);
        query('impactStatus').textContent = scenario.running ? 'Computing sampled visibility…' : '';
        const results = query('impactResults');
        results.replaceChildren();
        if (scenario.computed && changes.length) {
            const heading = document.createElement('p');
            heading.textContent = 'Largest changes (percentage points)';
            const list = document.createElement('ol');
            for (const row of changes.sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta)).slice(0, 20)) {
                const item = document.createElement('li');
                const button = document.createElement('button');
                button.textContent = `${title(row.id)} · ${row.existing.toFixed(1)}% → ${row.proposed.toFixed(1)}% (${row.delta >= 0 ? '+' : ''}${row.delta.toFixed(1)} pp)`;
                button.addEventListener('click', () => app.highlightImpactResult(row.id));
                item.append(button);
                list.append(item);
            }
            results.append(heading, list);
        }
    }

    app.onChange = refresh;
    refresh();
    applyBasemap();
}
