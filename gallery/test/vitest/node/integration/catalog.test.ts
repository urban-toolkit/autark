import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { examples } from '../../../../catalog';
import { exampleCode } from '../../../../code';
import { exampleSource } from '../../../../source';
import { previousPages, previousUi } from '../../../../previous-pages';

it('resolves each Gallery code to a matching page, module and both code panels', () => {
    const paths = new Set(examples.map(example => example.path));
    expect(paths.size).toBe(examples.length);
    for (const { id, title, description, modules, path } of examples) {
        const stem = id.toLowerCase();
        expect(path).toBe(`src/${modules[0]}/${stem}.html`);
        const html = readFileSync('gallery/' + path, 'utf8').replaceAll('&amp;', '&');
        expect(html, id).toContain(`<title>${id} · ${title} — Autark</title>`);
        expect(html, id).toContain(`>${title}</h1>`);
        expect(html, id).toContain(`>${description}</p>`);
        expect(html).toContain(`src="./${stem}.ts"`);
        expect(readFileSync('gallery/' + path.replace(/\.html$/, '.ts'), 'utf8')).not.toBe('');
        expect(exampleCode(id, {}).trim(), id).not.toBe('');
        expect(exampleSource(id, {}).trim(), id).not.toBe('');
    }
    for (const [id, previous] of Object.entries(previousPages)) {
        expect(examples.some(entry => entry.id === (previousUi[id] ?? id)), id).toBe(true);
        expect(paths.has(previous), previous).toBe(false);
    }
});


it('keeps the MAP09 focus on district opacity and borders alone', () => {
    const focus = `map.updateRenderInfo('salzburg-districts', {
  opacity: 0.3,
  showBorders: true,
});`;
    expect(exampleCode('MAP09', {})).toBe(focus);
    expect(exampleCode('MAP09', { opacity: '0.1' })).toBe(focus);
    expect(exampleCode('MAP09', { 'district-opacity': '0', 'show-borders': 'false' })).toBe(
        `map.updateRenderInfo('salzburg-districts', {
  opacity: 0,
  showBorders: false,
});`);
});

it('omits the imagery checkbox on MAP10 and MAP12 and focuses MAP10 on loading tiles', () => {
    const page = (id: string) => readFileSync(`gallery/src/autk-map/${id}.html`, 'utf8');
    for (const id of ['map10', 'map12']) {
        expect(page(id)).not.toMatch(/show-tiles|Show imagery/i);
    }
    expect(exampleCode('MAP10', { 'source-select': 'osmDark' })).toBe(
        "map.loadTiles('imagery', { source: TILE_SOURCES.osmDark });");
});

it('keeps three lens lessons with the vector context below both raster comparisons', () => {
    expect(examples.filter(item => item.topics?.includes('magic lens')).map(item => item.id)).toEqual(['MAP19', 'MAP20', 'MAP21']);
    for (const id of ['MAP19', 'MAP20']) {
        const copy = exampleSource(id, { opacity: '0.4' });
        expect(copy).toContain(exampleCode(id, {}));
        expect(copy).toContain('opacity: 0.4');
        expect(copy).toContain(id === 'MAP19'
            ? "map.setLayerOrder([...context.map(layer => layer.name), 'population', 'land_cover'])"
            : "map.setLayerOrder(['land', 'parks', 'water', 'streets', 'Red', 'Near infrared'])");
    }
});
