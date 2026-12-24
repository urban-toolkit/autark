import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { expect, it, onTestFinished } from 'vitest';
import { checkpoint } from '../../../local-cache.mjs';

function temporary() {
    const dir = mkdtempSync(join(tmpdir(), 'autark-local-'));
    onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
    return dir;
}

it('plans identical files in dev, task, affected, PR and main for the same diff', () => {
    const cwd = temporary();
    const env = { ...process.env, BASE_SHA: 'HEAD', GITHUB_STEP_SUMMARY: '', GIT_CONFIG_GLOBAL: '/dev/null' };
    const options = { cwd, env, encoding: 'utf8', stdio: 'pipe' };
    const git = (...args) => execFileSync('git', args, options).trim();
    const node = (...args) => execFileSync(process.execPath, args, options);
    const write = (path, content = '') => {
        mkdirSync(dirname(join(cwd, path)), { recursive: true });
        writeFileSync(join(cwd, path), content);
    };
    git('init', '-q');
    write('.gitignore', '.cache/\n');
    for (const name of ['catalog', 'owners', 'impact', 'local-cache', 'local', 'affected', 'run', 'results']) {
        const file = 'test/' + name + '.mjs';
        cpSync(file, join(cwd, file));
    }
    const map = 'autk-map/test/vitest/node/unit/map.test.ts';
    const boundary = 'test/vitest/browser/integration/map-plot.webgpu.ts';
    const gallery = 'gallery/test/playwright/e2e/pages.spec.ts';
    const tutorial = 'tutorial/test/playwright/e2e/pages.spec.ts';
    const urbane = 'usecases/test/vitest/node/unit/urbane/roads.test.ts';
    const cases = [
        ['autk-map/src/map.ts', [map, gallery, boundary]],
        ['usecases/src/urbane/main.ts', [urbane]],
        ['gallery/index.html', [gallery]],
        ['tutorial/index.html', [tutorial]],
    ];
    for (const file of [map, boundary, gallery, tutorial, urbane, 'usecases/test/vitest/node/unit/shadows/scene.test.ts']) write(file);
    git('add', '.');
    git('-c', 'user.name=Test', '-c', 'user.email=test@example.org', 'commit', '-qm', 'fixture');
    env.GITHUB_SHA = git('rev-parse', 'HEAD');
    const preview = (...args) => node('test/run.mjs', ...args).split('\n').filter(line => line.endsWith('.ts'));
    const replay = () => node('--input-type=module', '-e', "import {affected} from './test/affected.mjs'; affected(['--ci-plan'])");
    for (const [path, expected] of cases) {
        write(path);
        for (const mode of ['dev', 'task']) expect(preview(mode, '--plan')).toEqual(expected);
        expect(preview('plan', '--list')).toEqual(expected);
        for (const profile of ['pr', 'main']) {
            env.VERIFICATION_PROFILE = profile;
            expect(preview('plan', '--verification', '--list')).toEqual(expected);
            replay();
        }
        rmSync(join(cwd, path));
    }
    env.GITHUB_SHA = 'stale';
    expect(replay).toThrow(/CI selection changed/);
}, 20000);

it('keeps task and iteration work independent and detects edits, deletions and reversions', () => {
    const dir = temporary();
    const a = { base: 'main', context: 'one', inputs: { file: 'first', removed: null } };
    const b = { ...a, inputs: { file: 'second', removed: null } };
    const dev = join(dir, 'dev.json');
    const task = join(dir, 'task.json');
    expect(checkpoint(dev, a).paths).toEqual(['file', 'removed']);
    checkpoint(dev, a).pass(a);
    expect(checkpoint(dev, a).paths).toEqual([]);
    expect(checkpoint(dev, b).paths).toEqual(['file']);
    expect(checkpoint(task, b).paths).toEqual(['file', 'removed']);
    expect(checkpoint(dev, { ...a, inputs: {} }).paths).toEqual(['file', 'removed']);
    expect(checkpoint(dev, { ...a, context: 'two' }).paths).toEqual(['file', 'removed']);
    expect(checkpoint(dev, { ...a, base: 'new' }).paths).toEqual(['file', 'removed']);
});

it('retries interrupted work even after a forced run and rejects changes during execution', () => {
    const path = join(temporary(), 'receipt.json');
    const a = { base: 'main', context: 'one', inputs: { file: 'a' } };
    checkpoint(path, a).pass(a);
    const retry = checkpoint(path, a, true);
    retry.begin();
    expect(checkpoint(path, a).paths).toEqual(['file']);
    expect(() => retry.pass({ ...a, inputs: { file: 'b' } })).toThrow(/changed/);
    expect(checkpoint(path, a).paths).toEqual(['file']);
    retry.pass(a);
    expect(checkpoint(path, a).paths).toEqual([]);
});

it('reuses builds only with matching dependencies, inputs and output content', () => {
    const cwd = temporary();
    for (const name of ['autk-core', 'autk-map']) {
        mkdirSync(join(cwd, name, 'src'), { recursive: true });
        writeFileSync(join(cwd, name, 'src/index.ts'), 'first');
    }
    const module = new URL('../../../local-cache.mjs', import.meta.url).href;
    const script = [
        'import { localBuilds } from ' + JSON.stringify(module),
        "import { cpSync, mkdirSync, appendFileSync, writeFileSync } from 'node:fs'",
        "localBuilds(['autk-core', 'autk-map'], false, lib => {",
        "  mkdirSync(lib + '/dist', { recursive: true })",
        "  writeFileSync(lib + '/dist/index.js', 'ok')",
        "  appendFileSync('log', lib + ' ')",
        '})()',
    ].join('\n');
    const run = () => execFileSync(process.execPath, ['--input-type=module', '-e', script], { cwd });
    const log = () => readFileSync(join(cwd, 'log'), 'utf8').trim().split(' ');
    run();
    run();
    expect(log()).toEqual(['autk-core', 'autk-map']);
    writeFileSync(join(cwd, 'autk-map/dist/index.js'), 'stale');
    run();
    expect(log().slice(2)).toEqual(['autk-map']);
    writeFileSync(join(cwd, 'autk-core/src/index.ts'), 'other');
    run();
    expect(log().slice(3)).toEqual(['autk-core', 'autk-map']);
});
