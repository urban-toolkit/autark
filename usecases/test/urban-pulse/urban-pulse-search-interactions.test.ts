import { describe, expect, it, vi } from 'vitest';
import type { Ring } from '@urban-toolkit/autk-core';
import { UrbanPulseApp } from '../../src/urban-pulse/app';
import { IndexLookup } from '../../src/urban-pulse/selection';
import type { PulseRecord } from '../../src/urban-pulse/data';

function fixture() {
    const pulses: PulseRecord[] = ['nyc:source', 'nyc:outside', 'sf:source', 'sf:result'].map((id, i) => ({
        id, datasetId: id.split(':')[0], sourceId: id.split(':')[1], name: id,
        lonLat: i % 2 === 0 ? [0, 0] : [10, 10], overallRank: 1, rankByResolution: {},
        beats: { dayOfWeek: { fn: Array(7).fill(i / 4), maxTime: Array(7).fill(1), sigMaxTime: Array(7).fill(0) } },
    }));
    const views = ['nyc', 'sf'].map(id => ({
        dataset: { id, shortLabel: id, coverage: { resolutions: ['dayOfWeek'] } },
        pulses: pulses.filter(pulse => pulse.datasetId === id),
        lookup: new IndexLookup(pulses.filter(pulse => pulse.datasetId === id).map(pulse => pulse.id)),
        map: { setVisiblePulses: vi.fn(), setHover: vi.fn(), hasBasemap: () => false },
        requester: { request: vi.fn() },
        overlay: { available: true },
    }));
    const app = new UrbanPulseApp();
    Object.assign(app, { views, manifest: { heatmap: {} }, pulseById: new Map(pulses.map(pulse => [pulse.id, pulse])) });
    const interaction = app as unknown as {
        handleMapSelection(datasetId: string, indices: number[]): void;
        handleRegionsChanged(datasetId: string, rings: Ring[]): void;
    };
    return { app, views, interaction };
}

const ring: Ring = [[-1, -1], [1, -1], [1, 1], [-1, 1], [-1, -1]];

describe('Urban Pulse time resolution', () => {
    it('selects each resolution’s default bin and requests it for both maps', () => {
        const { app, views } = fixture();
        const defaults = [
            { resolution: 'dayOfWeek', bin: 3 },
            { resolution: 'month', bin: 5 },
            { resolution: 'hour', bin: 11 },
        ] as const;
        for (const expected of defaults) {
            app.setBin(0);
            app.setResolution(expected.resolution);
            expect(app.getSnapshot()).toMatchObject(expected);
            for (const view of views) expect(view.requester.request).toHaveBeenLastCalledWith(expected);
        }
    });

    it('starts at hour label 12 without resetting manual bin changes in the same resolution', () => {
        const { app } = fixture();
        expect(app.getSnapshot()).toMatchObject({ resolution: 'hour', bin: 11 });
        app.setBin(2);
        app.setResolution('hour');
        expect(app.getSnapshot()).toMatchObject({ resolution: 'hour', bin: 2 });
    });
});

describe('Urban Pulse query sources versus result selection', () => {
    it('draws, edits and clears map queries, discarding stale similarity selections', () => {
        const { app, views, interaction } = fixture();
        interaction.handleRegionsChanged('nyc', [ring]);
        let state = app.getSnapshot();
        expect([...state.searchReferenceIds]).toEqual(['nyc:source']);
        expect(state.selectedPulseIds.size).toBe(0);
        expect(state.similarityResult?.references.map(pulse => pulse.id)).toEqual(['nyc:source']);
        expect(views[0].map.setVisiblePulses).toHaveBeenLastCalledWith(null);
        app.setSelection(['sf:result'], 'similarity');
        interaction.handleRegionsChanged('sf', [ring]);
        state = app.getSnapshot();
        expect([...state.searchReferenceIds].sort()).toEqual(['nyc:source', 'sf:source']);
        expect([...state.selectedPulseIds]).toEqual([]);
        expect(state.similarityFilterActive).toBe(false);
        expect(views[1].map.setVisiblePulses).toHaveBeenLastCalledWith(null);
        expect(views[0].map.setVisiblePulses).toHaveBeenLastCalledWith(null);
        interaction.handleRegionsChanged('nyc', []);
        expect([...app.getSnapshot().searchReferenceIds]).toEqual(['sf:source']);
        app.clearSelection();
        state = app.getSnapshot();
        expect(state.selectedPulseIds.size).toBe(0);
        expect([...state.searchReferenceIds]).toEqual(['sf:source']);
        interaction.handleRegionsChanged('sf', []);
        expect(app.getSnapshot().similarityResult).toBeUndefined();
        expect(views[1].map.setVisiblePulses).toHaveBeenLastCalledWith(null);
    });

    it('clears plot selections and beats when the final region query is removed', () => {
        const { app, views, interaction } = fixture();
        interaction.handleRegionsChanged('nyc', [ring]);
        app.setSelection(['sf:result'], 'similarity');
        interaction.handleRegionsChanged('nyc', []);
        const state = app.getSnapshot();
        expect(state.searchReferenceIds.size).toBe(0);
        expect(state.similarityResult).toBeUndefined();
        expect(state.selectedPulseIds.size).toBe(0);
        expect(views.every(view => view.map.setVisiblePulses.mock.lastCall?.[0] === null)).toBe(true);
    });

    it('filters each map to selected results without forcing query references to stay visible', () => {
        const { app, views, interaction } = fixture();
        interaction.handleRegionsChanged('nyc', [ring]);
        app.setSelection(['sf:result'], 'similarity');
        expect(views[0].map.setVisiblePulses).toHaveBeenLastCalledWith([]);
        expect(views[1].map.setVisiblePulses).toHaveBeenLastCalledWith([1]);
        app.clearSelection();
        expect(views.every(view => view.map.setVisiblePulses.mock.lastCall?.[0] === null)).toBe(true);
        expect([...app.getSnapshot().searchReferenceIds]).toEqual(['nyc:source']);
    });

    it('restricts similarity candidates to Rank Overview without feedback from similarity selection', () => {
        const { app, interaction } = fixture();
        interaction.handleRegionsChanged('nyc', [ring]);
        app.setSelection(['nyc:outside', 'sf:result'], 'rank:hour', true);
        let state = app.getSnapshot();
        expect(state.similarityResult?.matches.map(match => match.pulse.id).sort()).toEqual(['nyc:outside', 'sf:result']);
        app.setSelection(['sf:result'], 'similarity');
        state = app.getSnapshot();
        expect([...state.overviewPulseIds].sort()).toEqual(['nyc:outside', 'sf:result']);
        expect(state.similarityResult?.matches.map(match => match.pulse.id).sort()).toEqual(['nyc:outside', 'sf:result']);
        app.setSelection([], 'similarity', false);
        expect([...app.getSnapshot().selectedPulseIds].sort()).toEqual(['nyc:outside', 'sf:result']);
        expect(app.getSnapshot().overviewFilterActive).toBe(true);
        expect([...app.getSnapshot().overviewPulseIds].sort()).toEqual(['nyc:outside', 'sf:result']);
        app.setSelection([], 'rank:hour', true); // An active brush with no hits is not an unfiltered query.
        expect(app.getSnapshot().similarityResult?.matches).toEqual([]);
        app.setSelection([], 'rank:hour', false);
        expect(app.getSnapshot().similarityResult?.matches).toHaveLength(3);
    });

    it('combines overview and similarity brushes for beats and both map views', () => {
        const { app, views, interaction } = fixture();
        interaction.handleRegionsChanged('nyc', [ring]);
        app.setSelection(['nyc:outside', 'sf:source', 'sf:result'], 'rank:hour', true);
        expect([...app.getSnapshot().selectedPulseIds].sort()).toEqual(['nyc:outside', 'sf:result', 'sf:source']);
        expect(views[0].map.setVisiblePulses).toHaveBeenLastCalledWith([1]);
        expect(views[1].map.setVisiblePulses).toHaveBeenLastCalledWith([0, 1]);
        app.setSelection(['sf:result', 'nyc:source'], 'similarity', true);
        let state = app.getSnapshot();
        expect([...state.selectedPulseIds]).toEqual(['sf:result']); // A reference outside the overview cannot bypass it.
        expect([...state.overviewPulseIds].sort()).toEqual(['nyc:outside', 'sf:result', 'sf:source']);
        expect(views[0].map.setVisiblePulses).toHaveBeenLastCalledWith([]);
        expect(views[1].map.setVisiblePulses).toHaveBeenLastCalledWith([1]);
        app.setSelection([], 'similarity', true); // Active brush with no hits hides all, not the overview fallback.
        state = app.getSnapshot();
        expect(state.similarityFilterActive).toBe(true);
        expect(state.selectedPulseIds.size).toBe(0);
        expect(views.every(view => view.map.setVisiblePulses.mock.lastCall?.[0].length === 0)).toBe(true);
        app.setSelection([], 'similarity', false);
        expect([...app.getSnapshot().selectedPulseIds].sort()).toEqual(['nyc:outside', 'sf:result', 'sf:source']);
        expect(views[0].map.setVisiblePulses).toHaveBeenLastCalledWith([1]);
        expect(views[1].map.setVisiblePulses).toHaveBeenLastCalledWith([0, 1]);
        app.setSelection(['sf:result'], 'similarity', true);
        interaction.handleRegionsChanged('nyc', [ring]); // The same query must not reset the downstream brush.
        expect(app.getSnapshot().similarityFilterActive).toBe(true);
        interaction.handleRegionsChanged('sf', [ring]); // A changed query invalidates its old downstream brush.
        expect(app.getSnapshot().similarityFilterActive).toBe(false);
        expect([...app.getSnapshot().selectedPulseIds].sort()).toEqual(['nyc:outside', 'sf:result', 'sf:source']);
        app.setSelection(['sf:result'], 'similarity', true);
        app.setSelection(['nyc:outside'], 'rank:hour', true); // Changing overview clears downstream state.
        expect(app.getSnapshot().similarityFilterActive).toBe(false);
        expect([...app.getSnapshot().selectedPulseIds]).toEqual(['nyc:outside']);
        app.setSelection([], 'rank:hour', false);
        expect(app.getSnapshot().selectedPulseIds.size).toBe(0);
        expect(views.every(view => view.map.setVisiblePulses.mock.lastCall?.[0] === null)).toBe(true);
    });

    it('uses map point picking as a query reference rather than a beat selection', () => {
        const { app, interaction } = fixture();
        interaction.handleMapSelection('nyc', [1]);
        const state = app.getSnapshot();
        expect([...state.searchReferenceIds]).toEqual(['nyc:outside']);
        expect(state.selectedPulseIds.size).toBe(0);
        app.setSelection(['sf:result'], 'similarity');
        interaction.handleMapSelection('nyc', []);
        expect(app.getSnapshot().searchReferenceIds.size).toBe(0);
        expect(app.getSnapshot().selectedPulseIds.size).toBe(0);
        expect(app.getSnapshot().similarityResult).toBeUndefined();
    });
});
