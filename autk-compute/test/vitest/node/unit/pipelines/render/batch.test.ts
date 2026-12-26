import { describe, expect, it } from 'vitest';
import { renderBatchSize } from '../../../../../../src/pipelines/render/batch';

describe('camera samples per render pass', () => {
    it('splits 13,000 samples of 4,000 single-triangle objects before the draw limit', () => {
        expect(renderBatchSize(13_000, 4_000, 4_000)).toBe(12_500);
    });

    it('accepts the exact draw limit and rejects a single sample above it', () => {
        expect(renderBatchSize(2, 50_000_000, 50_000_000)).toBe(1);
        expect(() => renderBatchSize(2, 50_000_001, 100_000_001)).toThrow(/draw limit/);
    });

    it('keeps the smaller device limit for empty and populated scenes', () => {
        expect(renderBatchSize(3, 0, 0)).toBe(3);
        expect(renderBatchSize(3, 4_000, 4_000)).toBe(3);
    });
});
