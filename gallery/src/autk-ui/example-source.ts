import cameraModule from '../../../usecases/src/shared/camera-param.ts?raw';
import selectionModule from './neighborhood-selection.ts?raw';
import exampleCss from '../../example.css?raw';
import uiCss from './ui-gallery.css?raw';

const examples: Record<string, string> = {
    U01: 'url-state-map',
    U02: 'linked-map-plot',
    U03: 'brush-end-latest',
    U04: 'map-drawer-chrome',
    U05: 'split-workspace-tabs',
    U06: 'grid-workspace',
    U07: 'modal-popover',
    U08: 'reproducible-view',
};
const sources = import.meta.glob<string>(['./*.ts', './*.html', '!./example-source.ts'], {
    eager: true,
    query: '?raw',
    import: 'default',
});

export function uiExampleSource(id: string): string | undefined {
    const name = examples[id];
    if (!name) return undefined;
    const page = sources[`./${name}.html`];
    const workspace = page.slice(page.indexOf('        <div id="app"'), page.indexOf('        <footer class="page-footer">')).trim();
    const bodyClasses = page.match(/<body class="([^"]+)"/)?.[1] ?? 'gallery-example';
    const program = sources[`./${name}.ts`];
    const camera = cameraModule
        .replace(/^import type \{ AutkMap \}.*\n/m, '')
        .replace('import { custom, type Codec }', 'import { custom as cameraCodec, type Codec }')
        .replace('return custom<', 'return cameraCodec<');
    const selection = selectionModule
        .replace(/^import type \{ FeatureCollection \}.*\n/m, '')
        .replace('import { custom }', 'import { custom as selectionCodec }')
        .replace('= custom<', '= selectionCodec<');
    return [
        '// Run as a TypeScript module with Vite. Put mnt_neighs_proj.geojson in public/data.',
        program.slice(0, program.indexOf('const BASE_URL'))
            .replace(/^import .*from '\.\.\/example';\n/m, '')
            .replace(/^import .*from '\.\/camera-param';\n/m, '')
            .replace(/^import .*from '\.\/neighborhood-selection';\n/m, '')
            .trim(),
        camera.trim(),
        program.includes('neighborhood-selection') ? selection.trim() : '',
        `const style = document.createElement('style');
style.textContent = ${JSON.stringify(exampleCss + '\n' + uiCss)};
document.head.append(style);
document.body.classList.add(...${JSON.stringify(bodyClasses.split(/\s+/))});
const mainElement = document.createElement('main');
mainElement.className = 'example-main';
mainElement.innerHTML = ${JSON.stringify(workspace)};
document.body.append(mainElement);

function onExampleDispose(cleanup: () => void): void {
    window.addEventListener('pagehide', (event) => { if (!event.persisted) cleanup(); }, { once: true });
}

const BASE_URL = '/';`,
        program.slice(program.indexOf('const BASE_URL')).replace(/^const BASE_URL = .*\n/m, '')
            .replace('void runExample(main);', 'await main();').trim(),
    ].filter(Boolean).join('\n\n');
}
