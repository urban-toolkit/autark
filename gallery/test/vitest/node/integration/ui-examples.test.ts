import { resolve } from 'node:path';
import ts from 'typescript';
import { expect, it } from 'vitest';
import * as dom from '@urban-toolkit/autk-ui/dom';
import { exampleSource } from '../../../../source';
import { examples } from '../../../../catalog';
import { uiExampleSource } from '../../../../src/autk-ui/example-source';

it('type-checks the standalone UI examples and the linked touch charts lesson', () => {
  const files = new Map<string, string>();
  for (const { id } of examples.filter((example) => example.modules[0] === 'autk-ui')) {
    const source = uiExampleSource(id);
    expect(source, id).toBeDefined();
    files.set(resolve('gallery', `${id}.ts`), source!);
  }
  files.set(resolve('gallery', 'PLOT13.ts'), exampleSource('PLOT13', {}));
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
  // Check symbol origins so the state list codec cannot stand in for the DOM list component.
  const checker = program.getTypeChecker();
  const covered = new Set<string>();
  function visit(node: ts.Node) {
    if (ts.isCallExpression(node)) {
      const declaration = checker.getResolvedSignature(node)?.declaration;
      if (
        declaration &&
        ts.isFunctionDeclaration(declaration) &&
        declaration.name &&
        /autk-ui[\\/](src|dist)[\\/](layout|components|compositions|interaction|workspace)[\\/]/.test(declaration.getSourceFile().fileName)
      ) {
        covered.add(declaration.name.text);
      }
    }
    ts.forEachChild(node, visit);
  }
  for (const file of files.keys()) {
    if (file !== resolve('gallery', 'PLOT13.ts')) visit(program.getSourceFile(file)!);
  }
  expect(Object.keys(dom).filter((name) => name !== 'switch' && !covered.has(name))).toEqual([]);
  const diagnostics = ts.getPreEmitDiagnostics(program);
  expect(diagnostics.map((diagnostic) => ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n'))).toEqual([]);
});

it('restores neighborhood codes and historical links across reordering and ID changes', async () => {
  const { neighborhoodSelection } = await import('../../../../src/autk-ui/brush-state');
  const choices = (pairs: [string, number][]) => neighborhoodSelection({
    type: 'FeatureCollection',
    features: pairs.map(([nta2020, autkId]) => ({ type: 'Feature', properties: { nta2020 }, geometry: null, autkId })),
  });
  const { brushed, selected } = choices([['MN0201', 301], ['MN0101', 0]]);
  const ids = brushed.parse('0,3');
  expect(ids).toEqual([0, 301]);
  const saved = brushed.format(ids);
  expect(saved).toBe('MN0101,MN0201');
  const restored = choices([['MN0101', 901], ['MN0201', 14]]);
  expect(restored.brushed.parse(saved)).toEqual([901, 14]);
  expect(restored.selected.parse(selected.format(ids!))).toEqual([901, 14]);
  expect(brushed.parse(brushed.format([]))).toEqual([]);
  expect(brushed.parse(null)).toBeNull();
  expect(brushed.parse('MN0101,MN0202')).toBeNull();
  expect(selected.parse('999')).toEqual([]);
  expect(() => choices([['MN0101', 1], ['MN0101', 2]])).toThrow(/unique/);
});
