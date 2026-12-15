import { afterEach, describe, expect, it } from 'vitest';
import { choices } from '@urban-toolkit/autk-ui';
import { formatEditChipLabel, renderEditChips } from '../../src/shadows/ui';
import { cameraParam } from '../../src/shared/camera-param';
import type { BuildingEdit } from '../../src/shadows/engine/scenarios';

class MockChipElement {
    tagName: string;
    className = '';
    textContent = '';
    children: MockChipElement[] = [];

    constructor(tagName: string) {
        this.tagName = tagName;
    }

    replaceChildren(...nodes: MockChipElement[]): void {
        this.children = [...nodes];
    }
}

describe('Shadow Profiler scenario chips (XSS safety)', () => {
    const originalDocument = globalThis.document;

    afterEach(() => {
        if (originalDocument === undefined) {
            delete (globalThis as { document?: Document }).document;
        } else {
            globalThis.document = originalDocument;
        }
    });

    it('renders ordinary IDs and literal HTML punctuation via textContent without parsing markup', () => {
        (globalThis as unknown as { document: { createElement: (tag: string) => MockChipElement } }).document = {
            createElement: (tag: string) => new MockChipElement(tag),
        };

        const host = new MockChipElement('div');
        const maliciousId = '<img src=x onerror=alert(1)>';
        const edits: BuildingEdit[] = [
            { kind: 'demolish', sourceId: 'way/42' },
            { kind: 'replace', sourceId: maliciousId, heightMeters: 120 },
            { kind: 'add', sourceId: 'tower-1', footprint: [[0, 0], [1, 0], [1, 1], [0, 0]], heightMeters: 85 },
        ];

        renderEditChips(host as unknown as HTMLElement, edits);

        expect(host.children).toHaveLength(3);
        expect(host.children[0].className).toBe('edit-chip');
        expect(host.children[0].textContent).toBe(formatEditChipLabel(edits[0]));
        expect(host.children[0].textContent).toBe('− Demolished #way/42');
        expect(host.children[1].textContent).toBe(`↕ #${maliciousId} → 120m`);
        expect(host.children[1].children).toHaveLength(0);
        expect(host.children[2].textContent).toBe('+ Added 85m');
    });
});

describe('cameraParam full orientation codec', () => {
    it('round-trips a 90-degree yawed camera preserving exact up vector', () => {
        const view = choices({ cam: cameraParam() });
        const pose = [10, 20, 0, 10, 20, 500, 1, 0, 0] as [
            number, number, number, number, number, number, number, number, number,
        ];
        view.set('cam', pose);
        const encoded = view.params().get('cam');
        expect(encoded).toBe('10,20,0,10,20,500,1,0,0');

        const codec = cameraParam();
        expect(codec.parse(encoded)).toEqual([10, 20, 0, 10, 20, 500, 1, 0, 0]);
    });

    it('accepts legacy 6-number camera links by defaulting up to [0, 1, 0] and rejects zero up vectors', () => {
        const codec = cameraParam();
        expect(codec.parse('10,20,0,10,20,500')).toEqual([10, 20, 0, 10, 20, 500, 0, 1, 0]);
        expect(codec.parse('10,20,0,10,20,500,0,0,0')).toBeNull();
        expect(codec.parse('bad')).toBeNull();
    });
});

it('round-trips projection, clipping and fixed orthographic bounds in a camera snapshot', () => {
    const camera = {
        eye: [1, 2, 300], lookAt: [1, 2, 0], up: [0, 1, 0],
        direction: [0, 0, -1] as [number, number, number],
        projection: 'orthographic' as const, framingDistance: 300,
        fovyRadians: Math.PI / 4, near: 1, far: 500_000,
        orthographicBounds: { left: -30, right: 40, bottom: -20, top: 20 },
    };
    const codec = cameraParam();
    const encoded = codec.format(camera);
    expect(encoded).toMatch(/^v1:/);
    expect(codec.parse(encoded)).toEqual(camera);
});
