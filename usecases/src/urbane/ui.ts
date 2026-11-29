import type { UrbaneApp } from './app';
import { parseIndicatorCsv, prepareCsvPoints } from './csv-indicators';
import type { CsvAggregation, CsvTable } from './csv-indicators';
import { SCORE_FIELD, SKY_EXPOSURE_FIELD } from './compute';
import { buildingId, defaultBlocks, IMPACT_CHANGE_THRESHOLD, PROPOSAL_USES } from './impact';
import type { ImpactView, ProposalBlock, ProposalUse } from './impact';
import { ROAD_IMPACT_ID } from './sky-impact';

export function initUi(app: UrbaneApp): void {
    const query = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
    const levelButton = query<HTMLButtonElement>('levelBtn');
    const backButton = query<HTMLButtonElement>('backBtn');
    const proposalButton = query<HTMLButtonElement>('proposalBtn');
    const steps = [backButton, levelButton, proposalButton];
    const panels = { table: query('tablePanel'), design: query('designPanel'), impact: query('impactPanel') };
    const dataPanel = query('dataPanel');
    const dataTabs = [...dataPanel.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
    const selectDataTab = (tab: HTMLButtonElement) => {
        for (const button of dataTabs) {
            const selected = button === tab;
            button.setAttribute('aria-selected', String(selected));
            button.tabIndex = selected ? 0 : -1;
            query(button.dataset.panel!).hidden = !selected;
        }
    };
    dataTabs.forEach((tab, index) => {
        tab.addEventListener('click', () => selectDataTab(tab));
        tab.addEventListener('keydown', event => {
            const next = event.key === 'ArrowRight' ? (index + 1) % dataTabs.length
                : event.key === 'ArrowLeft' ? (index + dataTabs.length - 1) % dataTabs.length
                    : event.key === 'Home' ? 0 : event.key === 'End' ? dataTabs.length - 1 : undefined;
            if (next === undefined) return;
            event.preventDefault();
            selectDataTab(dataTabs[next]);
            dataTabs[next].focus();
        });
    });
    const impactContext = query('impactContext');
    const impactMetrics = query('impactMetrics');
    const buildingLoader = query('buildingsLoading');
    const buildingLoaderStatus = query('buildingsLoadingStatus');
    const dock: keyof typeof panels = 'table';
    const expandChart = query<HTMLButtonElement>('expandCompare');
    const thematic = query<HTMLSelectElement>('thematicSelect');
    const basemap = query<HTMLInputElement>('showBasemap');
    const roads = query<HTMLInputElement>('showRoads');
    roads.addEventListener('change', () => void act(() => app.setRoads(roads.checked)));
    const scoreStatus = query('scoreStatus');
    const proposalUse = query<HTMLSelectElement>('proposalUse');
    const computeImpact = query<HTMLButtonElement>('computeImpact');
    const impactAnalysis = query<HTMLSelectElement>('impactAnalysis');
    impactAnalysis.addEventListener('change', () => app.setImpactAnalysis(impactAnalysis.value as 'view' | 'sky'));
    const viewButtons = [...query('impactViews').querySelectorAll<HTMLButtonElement>('button')];
    const status = query('operationStatus');
    const datasets = app.datasets.map(dataset => ({ value: `sjoin.count.${dataset}`, label: dataset.replace(/_/g, ' ').replace(/\b\p{L}/gu, letter => letter.toUpperCase()) }));
    const baseIndicators = [{ value: SCORE_FIELD, label: 'Score' }, ...datasets, { value: SKY_EXPOSURE_FIELD, label: 'Sky Exposure' }];
    thematic.addEventListener('change', () => void act(() => app.updateThematic(thematic.value)));
    const applyBasemap = () => void act(() => {
        try { app.setBasemap(basemap.checked); }
        catch (error) {
            basemap.checked = false;
            throw error;
        }
    });
    basemap.addEventListener('change', applyBasemap);

    let sliders: HTMLInputElement[] = [];
    let axes: HTMLInputElement[] = [];
    let directions: HTMLInputElement[] = [];
    let indicatorSignature = '';
    let importScope = '';
    let scoreTimer: ReturnType<typeof setTimeout> | undefined;
    /** Applies the current weights after a short pause, so a drag or rapid clicks run once. */
    function applyScore(onError?: () => void): void {
        clearTimeout(scoreTimer);
        const run = () => {
            if (app.scenario) return;
            scoreStatus.textContent = '';
            void act(async () => {
                try {
                    await app.updateWeights(sliders.map(slider => app.activeDimensions.includes(slider.dataset.field!)
                        ? Number(slider.value) : 0), thematic.value, directions.map(input => input.checked));
                    scoreStatus.textContent = '';
                } catch (error) {
                    scoreStatus.textContent = '';
                    onError?.();
                    throw error;
                }
            }, true);
        };
        scoreTimer = setTimeout(run, 250);
    }
    function refreshIndicators(): void {
        const scope = app.uploadedIndicators.map(indicator => indicator.id).join(',') || 'base';
        const scopeChanged = scope !== importScope;
        importScope = scope;
        const signature = `${scope}:${app.activeDimensions.join(',')}`;
        if (signature === indicatorSignature) return;
        indicatorSignature = signature;
        const imported = app.uploadedIndicators.map(indicator => ({ ...indicator,
            label: indicator.label.replace(/_/g, ' ').replace(/\b\p{L}/gu, letter => letter.toUpperCase()),
        }));
        const indicators = [...baseIndicators, ...imported.map(indicator => ({ value: `csv.${indicator.id}`, label: indicator.label }))];
        thematic.replaceChildren(new Option('None', 'none'), ...indicators.filter(indicator => app.activeDimensions.includes(indicator.value))
            .map(({ value, label }) => new Option(label, value)));
        query('weightsSliders').replaceChildren();
        directions = [];
        sliders = [...app.weights, app.skyExposureWeight, ...imported.map(indicator => indicator.weight)].map((value, index) => {
            const name = [...datasets.map(dataset => dataset.label), 'Sky Exposure', ...imported.map(indicator => indicator.label)][index];
            const field = [...datasets.map(dataset => dataset.value), SKY_EXPOSURE_FIELD, ...imported.map(indicator => `csv.${indicator.id}`)][index];
            const active = app.activeDimensions.includes(field);
            const importedIndicator = imported[index - app.datasets.length - 1];
            const inverted = importedIndicator ? importedIndicator.lowerIsBetter : app.invertedFields.has(field);
            const row = document.createElement('div');
            row.className = 'weight-row';
            row.dataset.field = field;
            const caption = document.createElement('span');
            caption.textContent = name;
            const slider = document.createElement('input');
            Object.assign(slider, { type: 'range', min: '0', max: '1', step: '0.001', value: String(value) });
            slider.setAttribute('aria-label', name);
            slider.dataset.field = field;
            slider.disabled = !active;
            const amount = document.createElement('span');
            amount.className = 'weight-amount';
            amount.textContent = value.toFixed(3);
            slider.addEventListener('input', () => {
                const remaining = Math.max(0, 1 - sliders.reduce((sum, item) => sum + (item === slider || !app.activeDimensions.includes(item.dataset.field!) ? 0 : Number(item.value)), 0));
                slider.value = String(Math.min(Number(slider.value), Number(remaining.toFixed(3))));
                amount.textContent = Number(slider.value).toFixed(3);
                scoreStatus.textContent = '';
                applyScore();
            });
            const directionLabel = document.createElement('label');
            directionLabel.className = 'invert-toggle';
            directionLabel.title = 'Invert score direction: lower values are better';
            const direction = document.createElement('input');
            direction.type = 'checkbox';
            direction.checked = inverted;
            direction.dataset.direction = field;
            direction.setAttribute('aria-label', `${name}: lower is better`);
            direction.addEventListener('change', () => {
                const checked = direction.checked;
                scoreStatus.textContent = '';
                applyScore(() => { direction.checked = !checked; });
            });
            directionLabel.append(direction, 'Invert');
            row.append(caption, slider, amount, directionLabel);
            query('weightsSliders').appendChild(row);
            directions.push(direction);
            return slider;
        });
        axes = indicators.map(({ value, label }) => {
            const row = document.createElement('label');
            const input = document.createElement('input');
            Object.assign(input, { type: 'checkbox', value, checked: app.activeDimensions.includes(value) });
            input.addEventListener('change', () => {
                const selected = axes.filter(axis => axis.checked).map(axis => axis.value);
                if (selected.length < 2) {
                    input.checked = true;
                    status.textContent = 'Keep at least two active indicators.';
                    status.hidden = false;
                } else void act(() => app.setDimensions(selected), true);
            });
            row.append(input, label);
            const weightRow = [...query('weightsSliders').querySelectorAll<HTMLElement>('.weight-row')]
                .find(item => item.dataset.field === value);
            if (weightRow) weightRow.firstElementChild!.replaceChildren(row);
            else {
                const output = document.createElement('div');
                output.className = 'weight-row';
                const caption = document.createElement('span');
                caption.append(row);
                const note = document.createElement('span');
                note.className = 'chart-note';
                note.textContent = 'Computed';
                output.append(caption, note);
                query('weightsSliders').prepend(output);
            }
            return input;
        });
        if (scopeChanged) {
            csvChecked = false;
            csvApply.disabled = true;
            csvReport.textContent = '';
        }
    }

    const csvFile = query<HTMLInputElement>('csvFile');
    const csvAggregation = query<HTMLSelectElement>('csvAggregation');
    const csvValue = query<HTMLSelectElement>('csvValue');
    const csvLabel = query<HTMLInputElement>('csvLabel');
    const csvPreview = query<HTMLButtonElement>('csvPreview');
    const csvApply = query<HTMLButtonElement>('csvApply');
    const csvReport = query('csvReport');
    let csvTable: CsvTable | undefined;
    let csvChecked = false;
    csvFile.addEventListener('change', () => void act(async () => {
        csvTable = undefined;
        csvChecked = false;
        csvPreview.disabled = true;
        const file = csvFile.files?.[0];
        if (!file) return;
        if (file.size > 10 * 1024 * 1024) throw new Error('CSV files must be at most 10 MB.');
        const parsed = parseIndicatorCsv(await file.text());
        csvTable = parsed;
        csvValue.replaceChildren(...parsed.headers.filter(header => !['latitude', 'longitude', 'key'].includes(header.toLowerCase()))
            .map(header => new Option(header, header)));
        csvAggregation.value = 'count';
        csvLabel.value = file.name.replace(/\.csv$/i, '');
        csvReport.textContent = `${parsed.rows.length.toLocaleString()} observations loaded. Latitude/longitude are used automatically at both levels.`;
        csvPreview.disabled = false;
    }, true));
    for (const control of [csvAggregation, csvValue, csvLabel]) control.addEventListener('change', () => {
        csvChecked = false;
        csvApply.disabled = true;
        if (control === csvValue && csvAggregation.value !== 'count') csvLabel.value = csvValue.value;
        refresh();
    });
    csvPreview.addEventListener('click', () => void act(() => {
        csvChecked = false;
        if (!csvTable) throw new Error('Choose a CSV file first.');
        const prepared = prepareCsvPoints(csvTable, csvAggregation.value as CsvAggregation, csvValue.value);
        if (!csvLabel.value.trim()) throw new Error('Provide an indicator label.');
        csvReport.textContent = `${prepared.collection.features.length.toLocaleString()} valid point observations · ${prepared.missingValues.toLocaleString()} blank numeric values. Ready to join at both levels.`;
        csvChecked = true;
    }));
    csvApply.addEventListener('click', () => void act(async () => {
        if (!csvTable || !csvChecked) throw new Error('Check data before adding the indicator.');
        csvReport.textContent = 'Joining points to neighborhoods and buildings…';
        const report = await app.importCsv(csvTable, csvAggregation.value as CsvAggregation, csvValue.value, csvLabel.value);
        csvReport.textContent = `Added ${csvLabel.value} at both levels: ${report.neighborhoods.matchedFeatures.toLocaleString()}/${report.neighborhoods.totalFeatures.toLocaleString()} neighborhoods and ${report.buildings.matchedFeatures.toLocaleString()}/${report.buildings.totalFeatures.toLocaleString()} buildings have nearby observations. Weight starts at 0.`;
        csvChecked = false;
    }, true));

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
    expandChart.addEventListener('click', () => {
        const expanded = query('app').classList.toggle('compare-expanded');
        expandChart.textContent = expanded ? 'Compact' : 'Expand';
        expandChart.setAttribute('aria-pressed', String(expanded));
    });
    proposalUse.addEventListener('change', () => void act(() => {
        const use = proposalUse.value as ProposalUse;
        const blocks = defaultBlocks(use);
        app.updateProposal(use, blocks);
        showBlocks(blocks);
    }));
    computeImpact.addEventListener('click', () => void act(() => app.runImpact()));
    for (const button of viewButtons) button.addEventListener('click', () => app.setImpactView(button.dataset.view as ImpactView));

    function refresh(): void {
        refreshIndicators();
        const scenario = app.scenario;
        const neighborhoods = app.currentLevel === 'neighborhoods';
        const ids = neighborhoods ? app.selectedNeighIds : app.selectedBuildingIds;
        const names = neighborhoods ? [] : app.neighborhoodNames;
        const area = names.length === 1 ? names[0] : names.length > 1 ? `${names.length} neighborhoods` : 'Manhattan';
        query('scope').textContent = area;
        query('scope').title = area;
        const current = scenario ? proposalButton : neighborhoods ? backButton : levelButton;
        const stepIndex = steps.indexOf(current);
        for (const [index, step] of steps.entries()) {
            step.dataset.stepState = index < stepIndex ? 'complete' : index === stepIndex ? 'current' : 'upcoming';
            if (step === current) step.setAttribute('aria-current', 'step');
            else step.removeAttribute('aria-current');
        }
        const instructions = [
            'Explore the map and charts to select a neighborhood that fits your goals.',
            'Compare buildings across the views to select a development site.',
            'Define the building design and compute its impact.',
        ];
        query('mapGuideText').textContent = instructions[stepIndex];
        backButton.disabled = busy;
        levelButton.disabled = busy || (neighborhoods && !ids.length);
        proposalButton.disabled = busy || (!scenario && (neighborhoods || ids.length !== 1));
        levelButton.title = neighborhoods ? 'Select neighborhoods, then explore their buildings' : 'Return to building exploration';
        proposalButton.title = scenario ? 'Show proposal controls' : 'Select one building to test a replacement';
        query('exploreTools').hidden = !!scenario;
        query('impactViews').hidden = !scenario;
        query('tableHint').textContent = scenario ? 'Building indicators · site fixed' : neighborhoods
            ? '' : '';
        thematic.value = app.thematicColumn;
        thematic.disabled = busy || !!scenario;
        basemap.disabled = busy;
        roads.disabled = busy || scenario?.analysis === 'sky';
        roads.title = scenario?.analysis === 'sky' ? 'Impact road segments are always shown during road sky-exposure analysis.' : '';
        for (const control of [expandChart, ...axes]) control.disabled = busy;
        for (const direction of directions) direction.disabled = busy || !app.activeDimensions.includes(direction.dataset.direction!);
        for (const slider of sliders) slider.disabled = busy || !app.activeDimensions.includes(slider.dataset.field!);
        for (const control of [csvFile, csvAggregation, csvValue, csvLabel]) control.disabled = busy || !!scenario;
        csvValue.disabled = busy || !!scenario || csvAggregation.value === 'count';
        csvPreview.disabled = busy || !!scenario || !csvTable;
        csvApply.disabled = busy || !!scenario || !csvChecked;
        for (const axis of axes) axis.checked = app.activeDimensions.includes(axis.value);
        dataPanel.hidden = !!scenario;
        for (const [id, panel] of Object.entries(panels)) panel.hidden = scenario ? id === 'table' : id !== dock;
        query('app').classList.toggle('impact-mode', !!scenario);
        query('impactContent').hidden = !scenario;
        impactContext.hidden = !scenario;
        impactMetrics.replaceChildren();
        const sky = scenario?.analysis === 'sky';
        const impactChanges = sky ? scenario?.skyChanges ?? [] : (scenario?.changes ?? []).filter(row => row.id !== scenario?.siteId);
        const computed = sky ? scenario?.skyComputed : scenario?.computed;
        query('impactMeasure').textContent = `${sky ? 'Sky-exposure' : 'Sampled visibility'} change · only absolute changes greater than ${IMPACT_CHANGE_THRESHOLD} percentage point are shown.`;
        for (const legend of document.querySelectorAll<HTMLElement>('.legend .target')) legend.hidden = !!sky;
        for (const [label, count, kind] of [['Loss', impactChanges.filter(row => row.delta < -IMPACT_CHANGE_THRESHOLD).length, 'lost'], ['Gain', impactChanges.filter(row => row.delta > IMPACT_CHANGE_THRESHOLD).length, 'gained'], ['No change', impactChanges.filter(row => Math.abs(row.delta) <= IMPACT_CHANGE_THRESHOLD).length, 'unchanged'], ['Analyzed', impactChanges.length, 'analyzed']] as const) {
            const metric = document.createElement('p');
            metric.className = kind;
            const value = document.createElement('strong');
            value.textContent = String(count);
            metric.append(value, label);
            impactMetrics.append(metric);
        }
        if (!scenario) return;
        proposalUse.value = scenario.use;
        impactAnalysis.value = scenario.analysis;

        const title = (id: string) => {
            const feature = scenario.context.features.find(row => buildingId(row) === id);
            const properties = feature?.properties ?? (id === scenario.siteId ? scenario.site.properties : undefined);
            return properties?.name || [properties?.['addr:housenumber'], properties?.['addr:street']].filter(Boolean).join(' ') || `Building ${id}`;
        };
        query('siteStatus').textContent = title(scenario.siteId);
        const stories = scenario.blocks.reduce((sum, block) => sum + block.stories, 0);
        const height = scenario.blocks.reduce((sum, block) => sum + block.stories * block.floorHeight, 0);
        query('modelDetails').textContent = `${scenario.blocks.length} ${scenario.blocks.length === 1 ? 'block' : 'blocks'} · ${stories} stories · ${height.toFixed(1)} m tall`;
        query('targetStatus').textContent = sky ? `${scenario.roads.features.length} road segments within 300 m · no target needed`
            : scenario.targetId ? `Target: ${title(scenario.targetId)}` : 'Double-click a target building';
        computeImpact.disabled = scenario.running || (sky ? !scenario.roads.features.length : !scenario.targetId);
        for (const button of viewButtons) {
            button.disabled = button.dataset.view === 'difference' && !computed;
            button.setAttribute('aria-pressed', String(button.dataset.view === scenario.view));
        }
        const changes = impactChanges.filter(row => Math.abs(row.delta) > IMPACT_CHANGE_THRESHOLD);
        query('impactStatus').textContent = scenario.running ? sky ? 'Computing sky exposure…' : 'Computing sampled visibility…'
            : computed && !changes.length ? `No changes exceed ${IMPACT_CHANGE_THRESHOLD} percentage point.` : '';
        const results = query('impactResults');
        results.replaceChildren();
        if (!computed || !changes.length) {
            const empty = document.createElement('p');
            empty.textContent = scenario.running ? 'The results will appear here when the analysis finishes.'
                : computed ? 'No surrounding elements exceed the impact threshold.' : 'Compute an impact analysis to see the impacted elements.';
            results.append(empty);
        }
        if (computed && changes.length) {
            const heading = document.createElement('p');
            heading.textContent = `Impacted ${sky ? 'road segments' : 'buildings'} (${changes.length}) · percentage points`;
            const list = document.createElement('ol');
            for (const row of changes.sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta))) {
                const item = document.createElement('li');
                const button = document.createElement('button');
                const road = sky ? scenario.roads.features.find(feature => feature.properties?.[ROAD_IMPACT_ID] === row.id) : undefined;
                const label = sky ? `${road?.properties?.name || 'Road'} · segment ${Number(row.id) + 1}` : title(row.id);
                const name = document.createElement('strong');
                name.textContent = label;
                const values = document.createElement('span');
                values.className = 'result-values';
                const comparison = document.createElement('span');
                comparison.textContent = `${row.existing.toFixed(1)}% → ${row.proposed.toFixed(1)}%`;
                const delta = document.createElement('span');
                delta.className = `result-delta ${row.delta < 0 ? 'loss' : 'gain'}`;
                delta.textContent = `${row.delta >= 0 ? '+' : ''}${row.delta.toFixed(1)} percentage points`;
                values.append(comparison, delta);
                button.append(name, values);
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
