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

it('restores saved neighborhood IDs after the input order changes', async () => {
  const { neighborhoodBrush, neighborhoodSelection } = await import('../../gallery/src/autk-ui/neighborhood-selection');
  const features = ['MN01', 'MN02', 'MN03'].map(nta2020 => ({
    type: 'Feature' as const, geometry: null, properties: { nta2020 },
  }));
  const original = neighborhoodSelection({ type: 'FeatureCollection', features });
  const reordered = neighborhoodSelection({ type: 'FeatureCollection', features: [...features].reverse() });
  const encoded = neighborhoodBrush.format(original.keys([0, 1]));
  expect(reordered.indices(neighborhoodBrush.parse(encoded)!)).toEqual([2, 1]);
  expect(neighborhoodBrush.parse(neighborhoodBrush.format([]))).toEqual([]);
  expect(neighborhoodBrush.parse(null)).toBeNull();
});
