import type { GalleryExample } from '../../catalog';

const additions = import.meta.glob<string>('./additions/U*.ts', { eager: true, query: '?raw', import: 'default' });

export function additionCode(id: string): string {
    const source = additions[`./additions/${id}.ts`];
    const focus = source.split('// Example focus\n')[1].split('// End focus')[0].trimEnd();
    const indent = focus.length - focus.trimStart().length;
    return focus.split('\n').map(line => line.slice(indent)).join('\n');
}

/** Both files reuse the original page and the same runExample lifecycle. */
export function additionSource(example: GalleryExample): string {
    const file = example.path.split('?')[0].replace('.html', '.ts');
    const module = `../autk-ui/additions/${example.id}`;
    const source = additions[`./additions/${example.id}.ts`].replace(/^ *\/\/ (Example focus|End focus)\n/gm, '');
    const beforeLoad = example.id === 'U13';
    const setup = source.includes('function enhance()')
        ? '  await main();\n  dispose(enhance());'
        : '  dispose(enhance(await main()));';
    return [
        `// src/autk-ui/additions/${example.id}.ts`,
        source.trim(),
        `\n// In ${file} (${example.baseId}), replace the final runExample call.`,
        "import { onExampleDispose as dispose } from '../example';",
        `import ${beforeLoad ? '{ duringLoad }' : 'enhance'} from '${module}';`,
        beforeLoad ? 'void runExample(() => duringLoad(main, () => location.reload(), dispose));'
            : `void runExample(async () => {\n${setup}\n}${example.baseId === 'D07' ? ', true' : ''});`,
    ].join('\n');
}
