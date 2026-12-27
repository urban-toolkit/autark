import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// The fragment shaders cannot run in these tests (they need a GPU), so this only guards the source: each shader that
// draws a highlight must not leave it at the layer's opacity, where it could vanish, and must use the opacity it chose
// for its output. `highlight-opacity.webgpu.ts` renders faint layers with a highlight and reads their pixels.
const shaders = [
    // Lines draw a highlight opaque, and areas lower this least opacity.
    ['triangle-01.frag.wgsl', /drawOpacity\s*=\s*max\(opacity,\s*leastHighlightOpacity\)/],
    ['buildings-01.frag.wgsl', /drawOpacity\s*=\s*1\.0/],
    ['sprite.frag.wgsl', /drawOpacity\s*=\s*1\.0/],
] as const;

it('draws highlighted lines opaque unless a pipeline asks for less', () => {
    const source = readFileSync(new URL('../../../../src/shaders/triangle-01.frag.wgsl', import.meta.url), 'utf8');
    expect(source).toMatch(/override leastHighlightOpacity\s*:\s*f32\s*=\s*1\.0;/);
    const lines = readFileSync(new URL('../../../../src/pipeline-polyline.ts', import.meta.url), 'utf8');
    expect(lines).not.toMatch(/leastHighlightOpacity/);
});

describe.each(shaders)('%s', (file, opacity) => {
    const source = readFileSync(new URL(`../../../../src/shaders/${file}`, import.meta.url), 'utf8');

    it('chooses the opacity of a highlighted feature', () => {
        const branch = source.slice(source.indexOf('showHighlight >'));
        expect(branch.slice(0, branch.indexOf('}'))).toMatch(opacity);
    });

    it('outputs the draw opacity, not the layer opacity, for every feature', () => {
        expect(source).toMatch(/var drawOpacity\s*=\s*opacity;/);
        expect(source).toMatch(/\*\s*drawOpacity,\s*drawOpacity\)/);
        expect(source).not.toMatch(/\*\s*opacity,\s*opacity\)/);
    });
});

// Selected tiles have marks with an opacity of their own. `tile-selection.webgpu.ts` checks them on a GPU.
it.each(['tile-mark-fill.vert.wgsl', 'tile-mark-outline.vert.wgsl', 'tile-mark.frag.wgsl'])('%s does not fade the marks with the layer', (file) => {
    const source = readFileSync(new URL(`../../../../src/shaders/${file}`, import.meta.url), 'utf8');
    expect(source).not.toMatch(/var<uniform>\s+opacity/);
});
