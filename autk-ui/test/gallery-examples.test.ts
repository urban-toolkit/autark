import { resolve } from 'node:path';
import ts from 'typescript';
import { expect, it } from 'vitest';
import * as dom from '../src/dom';
import { examples } from '../../gallery/catalog';
import { uiExampleSource } from '../../gallery/src/autk-ui/example-source';

it('type-checks the standalone TypeScript shown for every UI gallery example', () => {
  const files = new Map<string, string>();
  for (const { id } of examples.filter((example) => example.modules[0] === 'autk-ui')) {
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
  for (const file of files.keys()) visit(program.getSourceFile(file)!);
  expect(Object.keys(dom).filter((name) => name !== 'switch' && !covered.has(name))).toEqual([]);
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
