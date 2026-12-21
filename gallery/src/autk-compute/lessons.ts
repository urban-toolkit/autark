// The excerpts and complete programs come from the same modules as the live examples.
const sources = import.meta.glob<string>(['./*.ts', '!./lessons.ts', './*.html'], {
    eager: true,
    query: '?raw',
    import: 'default',
});
const pages: Record<string, string> = {
    A10: 'raycast',
    A11: 'sunlight',
    A12: 'skyline',
    A13: 'collisions',
    A14: 'clusters',
    A15: 'fares',
    A16: 'airport-windows',
    A17: 'casters',
    A18: 'parking',
    A19: 'moran',
    A20: 'density',
    A21: 'access',
    A22: 'long-trips',
};

export function computeExcerpt(id: string) {
    if (!(id in pages)) return;
    const program = sources['./' + pages[id] + '.ts'];
    const block = program.split('// API in focus\n')[1].split('// Display')[0].trimEnd();
    const indent = block.match(/^ */)![0].length;
    return block
        .split('\n')
        .map((line) => line.slice(indent))
        .join('\n');
}

export function computeSource(id: string) {
    if (!(id in pages)) return;
    const page = pages[id];
    const body = sources['./' + page + '.html'].split('<div class="controls">')[1].split('<footer')[0];
    const code = sources['./' + page + '.ts'];
    const files = [
        'study',
        ...['trips', 'downtown', 'street-samples', 'taxi-cells'].filter((file) => code.includes("from './" + file + "'")),
        page,
    ];
    const imports: string[] = [];
    const program = files
        .map((file) => sources['./' + file + '.ts'])
        .join('\n')
        .replace(/^import\s+(?:type\s+)?\{[^}]+\}\s+from\s+['"]([^'"]+)['"];/gm, (line, path: string) => {
            if (!path.startsWith('.')) imports.push(line);
            return '';
        });
    const note = files.includes('downtown')
        ? "// Add autarkDbAssets() from '@urban-toolkit/autk-db/vite' to your Vite plugins.\n"
        : '';
    return (
        note +
        '// Use the gallery files in public/data. Run this module in an empty page.\n' +
        imports.join('\n') +
        '\n\n' +
        'document.body.innerHTML = `<style>canvas{width:100%;height:480px}.grid{display:grid;grid-template-columns:repeat(13,1fr)}</style>\n<div class="controls">' +
        body.trimEnd() +
        '`;\n' +
        `function onExampleDispose(fn: () => void) { window.addEventListener('pagehide', fn, {once:true}); }
function setExampleState(state: string, message: string) {
    const status = document.querySelector<HTMLElement>('[data-example-status]')!;
    status.dataset.state = state;
    status.textContent = message;
}
async function runExample(start: () => Promise<void>, _preserve: boolean) {
    try { await start(); } catch (error) { setExampleState('error', String(error)); }
}\n\n` +
        program.trim()
    );
}
