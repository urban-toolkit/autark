import { uiReferences as catalog } from '../../catalog';
import cameraModule from '../../../usecases/src/shared/camera-param.ts?raw';
import selectionModule from './neighborhood-selection.ts?raw';
import exampleCss from '../../example.css?raw';
import uiCss from './ui-gallery.css?raw';

const examples = new Map(catalog
    .filter(example => example.modules[0] === 'autk-ui')
    .map(example => [example.id, example.path.slice('src/autk-ui/'.length, -'.html'.length)]));
// Keep workspace examples and their standalone code samples in sync.
const sources = import.meta.glob<string>(['./*.{ts,html}', '!./example-source.ts'], {
    eager: true,
    query: '?raw',
    import: 'default',
});

export function uiExcerpt(id: string): string | undefined {
    const program = sources[`./${examples.get(id)}.ts`];
    return program?.split('// Example focus')[1]?.split('// End focus')[0].trim();
}

export function uiExampleSource(id: string): string | undefined {
    const name = examples.get(id);
    if (!name) return undefined;
    const page = sources[`./${name}.html`];
    if (!page) throw new Error('Missing gallery page for ' + name);
    const workspace = page.slice(page.indexOf('        <div id="app"'), page.indexOf('        <footer class="page-footer">')).trim();
    const bodyClasses = page.match(/<body class="([^"]+)"/)?.[1] ?? 'gallery-example';
    const program = sources[`./${name}.ts`];
    if (uiExcerpt(id)) {
        return program
            .replace("import { onExampleDispose } from '../example';", '')
            .replace(/^\/\/ (Example focus|End focus)\n/gm, '')
            .replace("const host = document.querySelector<HTMLElement>('#app')!;", `
const host = document.createElement('div');
host.className = 'autk-ui-root autk-card';
host.style.position = 'relative';
document.body.append(host);
function onExampleDispose(cleanup: () => void) {
  window.addEventListener('pagehide', event => { if (!event.persisted) cleanup(); });
}
`);
    }
    const camera = cameraModule
        .replace(/^import type \{ AutkMap \}.*\n/m, '')
        .replace('export { cameraParam, type CameraPose };', '');
    const selection = selectionModule
        .replace('import { custom }', 'import { custom as selectionCodec }')
        .replace(/= custom</g, '= selectionCodec<');
    return [
        '// Run as a TypeScript module with Vite. Put mnt_neighs_proj.geojson in public/data.',
        program.slice(0, program.indexOf('const BASE_URL'))
            .replace(/^import .*from '\.\.\/example';\n/m, '')
            .replace(/^import .*from '\.\/camera-param';\n/m, '')
            .replace(/^import .*from '\.\/brush-state';\n/m, '')
            .trim(),
        camera.trim(),
        program.includes('brush-state') ? selection.trim() : '',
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
