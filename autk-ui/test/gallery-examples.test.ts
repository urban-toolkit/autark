import { resolve } from 'node:path';
import ts from 'typescript';
import { expect, it } from 'vitest';
import { uiExampleSource } from '../../gallery/src/autk-ui/example-source';

it('type-checks the standalone TypeScript shown for every UI gallery example', () => {
  const files = new Map<string, string>();
  for (let index = 1; index <= 8; index++) {
    const id = `U0${index}`;
    const source = uiExampleSource(id);
    expect(source, id).toBeDefined();
    files.set(resolve('gallery', `${id}.ts`), source!);
  }
  const options: ts.CompilerOptions = {
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    strict: true,
    skipLibCheck: true,
    noEmit: true,
    types: ['vite/client'],
  };
  const host = ts.createCompilerHost(options);
  const read = host.readFile.bind(host);
  const exists = host.fileExists.bind(host);
  host.readFile = (path) => files.get(path) ?? read(path);
  host.fileExists = (path) => files.has(path) || exists(path);
  const program = ts.createProgram([...files.keys()], options, host);
  const diagnostics = ts.getPreEmitDiagnostics(program);
  expect(diagnostics.map((diagnostic) => ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n'))).toEqual([]);
});

it('round-trips positional feature IDs and distinguishes empty and cleared brushes', async () => {
  const { brushFeatureIds } = await import('../../gallery/src/autk-ui/brush-state');
  expect(brushFeatureIds.format([0, 12, 3])).toBe('0,12,3');
  expect(brushFeatureIds.parse('0,12,3')).toEqual([0, 12, 3]);
  expect(brushFeatureIds.parse(brushFeatureIds.format([]))).toEqual([]);
  expect(brushFeatureIds.parse(null)).toBeNull();
  expect(brushFeatureIds.parse('MN01,MN02')).toBeNull();
});
