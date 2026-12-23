import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FeatureCollection } from 'geojson';
import { initUi } from '../../../../src/urbane/src/ui';
import type { UrbaneApp } from '../../../../src/urbane/src/app';
import { applyCsvIndicators, prepareCsvPoints } from '../../../../src/urbane/src/data';
import type { CsvAggregation, CsvIndicator, CsvTable } from '../../../../src/urbane/src/data';

const source: FeatureCollection = { type: 'FeatureCollection', features: [{
    type: 'Feature', geometry: { type: 'Point', coordinates: [0, 0] }, properties: { nta2020: 'MN01' },
}] };

afterEach(() => document.body.replaceChildren());

describe('Urbane CSV controls', () => {
    it('imports spatial data without join keys and exposes axes, colors, and score controls', async () => {
        const html = await fetch('/usecases/src/urbane/main.html').then(response => response.text());
        document.body.innerHTML = new DOMParser().parseFromString(html, 'text/html').body.innerHTML;
        document.querySelector<HTMLElement>('#loading-overlay')!.hidden = true;
        // Leave room for the full import report before expanding the chart.
        document.getElementById('workspace')!.style.height = '1000px';
        const stylesheet = document.createElement('link');
        stylesheet.rel = 'stylesheet';
        stylesheet.href = '/usecases/src/urbane/main.css';
        await new Promise<void>((resolve, reject) => {
            stylesheet.onload = () => resolve();
            stylesheet.onerror = () => reject(new Error('Could not load Urbane styles.'));
            document.head.append(stylesheet);
        });
        const uploaded: CsvIndicator[] = [];
        const updateWeights = vi.fn(async () => {});
        const app = {
            datasets: ['subway'], weights: [1], skyExposureWeight: 0, invertedFields: new Set<string>(), currentLevel: 'neighborhoods',
            dimensions: ['sjoin.count.subway', 'compute.score'], thematicColumn: 'compute.score',
            selectedNeighIds: [], selectedBuildingIds: [], neighborhoodNames: [], uploadedIndicators: uploaded,
            get activeDimensions() { return this.dimensions; },
            onChange: () => {}, setBasemap: () => {}, setRoads: () => {}, updateWeights,
            async setDimensions(dimensions: string[]) {
                this.dimensions = dimensions;
                if (!dimensions.includes(this.thematicColumn)) this.thematicColumn = dimensions.includes('compute.score') ? 'compute.score' : dimensions[0];
                this.onChange();
            },
            updateThematic(column: string) { this.thematicColumn = column; },
            async importCsv(table: CsvTable, aggregation: CsvAggregation, value: string, label: string) {
                expect(prepareCsvPoints(table, aggregation, value).rows).toHaveLength(2);
                uploaded.push({ id: 'upload1', label, weight: 0, lowerIsBetter: false,
                    values: { neighborhoods: new Map([['MN01', 2]]), active_buildings: new Map([['b0', 1]]) } });
                this.dimensions.push('csv.upload1');
                this.thematicColumn = 'csv.upload1';
                expect(applyCsvIndicators(source, uploaded, 'neighborhoods').features[0].properties?.csv.upload1).toBe(2);
                this.onChange();
                return { rows: 2, missingValues: 0, neighborhoods: { matchedFeatures: 1, totalFeatures: 1 }, buildings: { matchedFeatures: 1, totalFeatures: 2 } };
            },
        };
        initUi(app as unknown as UrbaneApp);
        const dataPanel = document.querySelector<HTMLElement>('#dataPanel')!;
        expect(dataPanel.closest('.compare-panel')).toBeNull();
        expect(dataPanel.querySelector('details')).toBeNull();
        expect(Array.from(dataPanel.querySelectorAll('[role="tab"]'), tab => tab.id)).toEqual(['tableTab', 'activeTab', 'csvTab']);
        const names = Array.from(dataPanel.querySelectorAll('.weight-row > span:first-child'), node => node.textContent);
        expect(names).toContain('Subway');
        expect(names).toContain('Sky Exposure');
        expect(document.querySelector('#axisMenu #weightsPanel')).not.toBeNull();
        const initialHeight = dataPanel.getBoundingClientRect().height;
        const initialChartTop = document.querySelector('#plotBodyParallel')!.getBoundingClientRect().top;
        document.querySelector<HTMLButtonElement>('#csvTab')!.click();
        const csv = document.querySelector<HTMLElement>('#csvMenu')!;
        expect(dataPanel.getBoundingClientRect().height).toBeGreaterThan(initialHeight);
        expect(csv.scrollHeight).toBeLessThanOrEqual(csv.clientHeight + 1);
        expect(document.querySelector('#plotBodyParallel')!.getBoundingClientRect().top).toBe(initialChartTop);
        expect(document.querySelector<HTMLElement>('#csvMenu')!.hidden).toBe(false);
        expect(document.querySelector<HTMLElement>('#axisMenu')!.hidden).toBe(true);
        expect(Array.from(document.querySelectorAll('#thematicSelect option'), node => (node as HTMLOptionElement).value)).not.toContain('sjoin.avg.skyExposure');
        const file = document.querySelector<HTMLInputElement>('#csvFile')!;
        const transfer = new DataTransfer();
        transfer.items.add(new File(['latitude,longitude,Income\n40.7,-74,25\n40.8,-73.9,40'], 'income.csv', { type: 'text/csv' }));
        file.files = transfer.files;
        file.dispatchEvent(new Event('change'));
        for (let i = 0; i < 40 && document.querySelector<HTMLButtonElement>('#csvPreview')!.disabled; i++) {
            await new Promise(resolve => setTimeout(resolve, 10));
        }
        const apply = document.querySelector<HTMLButtonElement>('#csvApply')!;
        expect(apply.disabled).toBe(true);
        document.querySelector<HTMLButtonElement>('#csvPreview')!.click();
        await new Promise(resolve => setTimeout(resolve, 0));
        expect(document.querySelector('#csvFeatureKey')).toBeNull();
        expect(document.querySelector('#csvKey')).toBeNull();
        expect(document.querySelector('#csvReport')!.textContent).toContain('2 valid point observations');
        expect(apply.disabled).toBe(false);
        apply.click();
        await new Promise(resolve => setTimeout(resolve, 0));
        expect(document.querySelector('#csvReport')!.textContent).toContain('1/1 neighborhoods and 1/2 buildings');
        expect(document.querySelector<HTMLSelectElement>('#thematicSelect')!.value).toBe('csv.upload1');
        expect(document.querySelector<HTMLInputElement>('#axisChoices input[value="csv.upload1"]')!.checked).toBe(true);
        document.querySelector<HTMLButtonElement>('#activeTab')!.click();
        expect(document.querySelector<HTMLElement>('#csvMenu')!.hidden).toBe(true);
        const weight = document.querySelector<HTMLInputElement>('#weightsSliders input[aria-label="Income"]')!;
        expect(weight.value).toBe('0');
        expect(weight.closest('.weight-row')!.querySelector('input[type="checkbox"]')?.getAttribute('value')).toBe('csv.upload1');
        const base = document.querySelector<HTMLInputElement>('#weightsSliders input[aria-label="Subway"]')!;
        base.value = '0'; base.dispatchEvent(new Event('input'));
        weight.value = '1'; weight.dispatchEvent(new Event('input'));
        const lower = document.querySelector<HTMLInputElement>('#weightsSliders input[data-direction="csv.upload1"]')!;
        lower.checked = true;
        expect(document.querySelector('#weightsCompute')).toBeNull();
        await new Promise(resolve => setTimeout(resolve, 320));
        expect(updateWeights).toHaveBeenCalledWith([0, 0, 1], 'csv.upload1', [false, false, true]);
        // Every weight or direction change recomputes on its own.
        const calls = updateWeights.mock.calls.length;
        document.querySelector<HTMLInputElement>('#weightsSliders input[aria-label="Subway"]')!.value = '0';
        document.querySelector<HTMLInputElement>('#weightsSliders input[aria-label="Income"]')!.value = '0.5';
        document.querySelector<HTMLInputElement>('#weightsSliders input[aria-label="Income"]')!.dispatchEvent(new Event('input'));
        await new Promise(resolve => setTimeout(resolve, 320));
        expect(updateWeights.mock.calls.length).toBe(calls + 1);
        expect(updateWeights.mock.calls.at(-1)![0]).toEqual([0, 0, 0.5]);
        const direction = document.querySelector<HTMLInputElement>('#weightsSliders input[data-direction="csv.upload1"]')!;
        direction.checked = true;
        direction.dispatchEvent(new Event('change'));
        await new Promise(resolve => setTimeout(resolve, 320));
        expect(updateWeights.mock.calls.length).toBe(calls + 2);
        expect(updateWeights.mock.calls.at(-1)![2]).toEqual([false, false, true]);
        document.querySelector<HTMLButtonElement>('#activeTab')!.click();
        const importedAxis = document.querySelector<HTMLInputElement>('#axisChoices input[value="csv.upload1"]')!;
        importedAxis.click();
        await new Promise(resolve => setTimeout(resolve, 0));
        expect(app.dimensions).not.toContain('csv.upload1');
        expect(document.querySelector('#thematicSelect option[value="csv.upload1"]')).toBeNull();
        const disabledWeight = document.querySelector<HTMLInputElement>('#weightsSliders input[aria-label="Income"]')!;
        expect(disabledWeight.disabled).toBe(true);
        expect(disabledWeight.closest('.weight-row')?.querySelector('input[type="checkbox"]')).not.toBeNull();
        await new Promise(resolve => setTimeout(resolve, 30));
        const panel = dataPanel.getBoundingClientRect();
        const chart = document.querySelector('#plotBodyParallel')!.getBoundingClientRect();
        expect(chart.bottom).toBeLessThanOrEqual(panel.top);
        expect(chart.height).toBeGreaterThan(60);
        expect(dataPanel.closest('#inspectorDrawer')).not.toBeNull();
        document.querySelector<HTMLButtonElement>('#activeTab')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
        expect(document.querySelector('#csvTab')!.getAttribute('aria-selected')).toBe('true');
        expect(document.querySelector<HTMLElement>('#csvMenu')!.hidden).toBe(false);
        expect(dataPanel.getBoundingClientRect().height).toBeGreaterThan(panel.height);
        expect(csv.scrollHeight).toBeLessThanOrEqual(csv.clientHeight + 1);
        expect(document.querySelector('#plotBodyParallel')!.getBoundingClientRect().top).toBe(chart.top);
        const drawer = document.getElementById('inspectorDrawer')!;
        const grip = drawer.querySelector<HTMLElement>('[data-edge="bottom"]')!;
        const adjust = (key: string) => grip.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
        const natural = drawer.offsetHeight;
        const expand = document.getElementById('expandCompare')!;
        expand.click();
        expect(csv.scrollHeight).toBeGreaterThan(csv.clientHeight);
        const bottom = (id: string) => document.getElementById(id)!.getBoundingClientRect().bottom;
        const top = (id: string) => document.getElementById(id)!.getBoundingClientRect().top;
        expect(bottom('csvFileHint')).toBeLessThan(top('csvFile'));
        for (const [previous, next] of [['csvFile', 'csvAggregation'], ['csvAggregation', 'csvValue'], ['csvValue', 'csvLabel']]) {
            const label = document.getElementById(next)!.closest('label')!;
            expect(bottom(previous)).toBeLessThan(label.getBoundingClientRect().top);
        }
        expect(bottom('csvLabel')).toBeLessThan(top('csvPreview'));
        expect(bottom('csvApply')).toBeLessThan(top('csvReport'));
        csv.scrollTop = csv.scrollHeight;
        expect(top('csvApply')).toBeGreaterThanOrEqual(top('csvMenu'));
        expect(bottom('csvReport')).toBeLessThanOrEqual(bottom('csvMenu'));
        expect(drawer.offsetHeight).toBe(natural);
        expand.click();
        adjust('ArrowUp');
        const custom = drawer.offsetHeight;
        expect(custom).toBeLessThan(natural);
        document.getElementById('activeTab')!.click();
        await Promise.resolve();
        expect(dataPanel.getBoundingClientRect().height).toBe(panel.height);
        document.getElementById('csvTab')!.click();
        await Promise.resolve();
        expect(drawer.offsetHeight).toBe(custom);
        adjust('Enter');
        expect(drawer.offsetHeight).toBe(natural);
        stylesheet.remove();
    });
});
