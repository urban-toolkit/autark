// Exercise the actual Markdown blocks against the built package in the WebGPU test browser.
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
const guide = readFileSync(resolve(root, '.doc/COMPUTE-EXAMPLES.md'), 'utf8').replaceAll('\r\n', '\n');
const code = (text) => text.match(/^```ts\n([\s\S]*?)^```/m)?.[1] ?? '';
const shared = code(guide.split(/^## Shared setup$/m)[1] ?? '');
if (!shared) throw new Error('Missing shared example setup.');

// The guide groups examples by topic. Keep the CLI numbers stable across sections.
const examples = [];
for (const section of guide.split(/^#{2,3} /m).slice(1)) {
    const [intro, ...parts] = section.split(/^#### (?=\d+\. )/m);
    for (const part of parts) {
        const title = part.split('\n')[0];
        const number = Number(title.split('.')[0]);
        const body = code(part);
        const expected = JSON.parse(body.match(/\/\/ => (.+)$/m)?.[1] ?? 'null');
        if (!body || expected === null) throw new Error('Missing snippet or expected output at ' + title);
        examples.push({ title, number, setup: code(intro), body, expected });
    }
}
examples.sort((a, b) => a.number - b.number);
if (examples.length < 104 || examples.some((e, i) => e.number !== i + 1))
    throw new Error('Check example numbers in COMPUTE-EXAMPLES.md.');

const [command, number] = process.argv.slice(2);
if (command === '--list') {
    console.log(examples.map((e) => e.title).join('\n'));
    process.exit(0);
}
const requested = command === '--source' ? number : command;
const selected = examples.filter((e) => requested === undefined || e.number === Number(requested));
if (!selected.length) throw new Error('Choose a number from 1 to ' + examples.length);
if (command === '--source') {
    if (selected.length !== 1) throw new Error('Use --source followed by the example number.');
    const { setup, body } = selected[0];
    console.log([shared, setup, body].filter(Boolean).join('\n'));
    process.exit(0);
}
const program = `
${shared}
function matches(got: unknown, want: unknown): boolean {
    if (typeof got === 'number' && typeof want === 'number') return Math.abs(got - want) < 1e-5;
    if (Array.isArray(want)) return Array.isArray(got) && got.length === want.length &&
        want.every((v,i) => matches(got[i],v));
    return got === want;
}

export async function runWebGpuCases() {
    const results: Record<string,unknown> = {};
    async function example(title: string, expected: unknown, run: (console: Pick<Console,'log'>) => Promise<void>) {
        try {
            await run({ log(value: unknown) { results[title] = value; } });
            if (!matches(results[title], expected))
                throw new Error('expected ' + JSON.stringify(expected) + ', got ' + JSON.stringify(results[title]));
        } catch (error) {
            throw new Error(title + ' — ' + String(error));
        }
    }
    ${selected
        .map(
            (e) => `await example(${JSON.stringify(e.title)}, ${JSON.stringify(e.expected)}, async console => {
        ${e.setup}
        ${e.body}
    });`,
        )
        .join('\n')}
    return { passed: Object.keys(results).length, results };
}
`;
mkdirSync(resolve(root, '.cache'), { recursive: true });
const dir = mkdtempSync(resolve(root, '.cache/compute-examples-'));
const file = resolve(dir, 'examples.ts');
const options = { cwd: root, stdio: 'inherit' };
try {
    writeFileSync(file, program);
    execFileSync(
        process.execPath,
        [
            'node_modules/typescript/bin/tsc',
            '--ignoreConfig',
            '--noEmit',
            '--strict',
            '--skipLibCheck',
            '--target',
            'ES2022',
            '--module',
            'ESNext',
            '--moduleResolution',
            'bundler',
            '--types',
            '@webgpu/types',
            file,
        ],
        options,
    );
    writeFileSync(file, program + `
import { test } from 'vitest';
import { gpuCase } from '../../test/fixtures/webgpu';
test('Compute documentation examples', gpuCase(runWebGpuCases));
`);
    execFileSync(process.execPath, ['node_modules/vitest/vitest.mjs', 'run', '--config', 'vitest.browser.config.mjs'], {
        ...options,
        env: { ...process.env, AUTK_EXAMPLE_FILE: relative(root, file).replaceAll('\\', '/') },
    });
} finally {
    rmSync(dir, { recursive: true, force: true });
}
