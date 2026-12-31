import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import ts from 'typescript';
import { expect, it } from 'vitest';
import * as ui from '@urban-toolkit/autk-ui';
import * as dom from '@urban-toolkit/autk-ui/dom';
import { exampleSource } from '../../../../source';
import { examples } from '../../../../catalog';
import { uiExampleSource, uiExcerpt } from '../../../../src/autk-ui/example-source';

it('uses the package design in every Gallery lesson that combines Autark UI with an analysis', () => {
  const stylesheet = readFileSync(resolve('gallery/src/autk-ui/ui-gallery.css'), 'utf8');
  expect(stylesheet).not.toMatch(/\.autk-|--autk-|#tools\b|#sizing\b|#proposal\b/);
  for (const { id, path } of examples.filter(example => example.modules.includes('autk-ui'))) {
    const page = readFileSync(resolve('gallery', path), 'utf8');
    expect(page, id).toContain('autk-ui-root');
    for (const [, css] of page.matchAll(/<style>([\s\S]*?)<\/style>/g)) {
      expect(css, id).not.toMatch(/\.autk-|--autk-|\b(?:button|select|input|output)\b/);
    }
  }
});

it('checks the UI examples, guide recipes and linked touch charts lesson', () => {
  const files = new Map<string, string>();
  for (const { id } of examples.filter((example) => example.modules[0] === 'autk-ui')) {
    const source = uiExampleSource(id);
    expect(source, id).toBeDefined();
    files.set(resolve('gallery', `${id}.ts`), source!);
  }
  const guide = readFileSync(new URL('../../../../../autk-ui/README.md', import.meta.url), 'utf8');
  const snippet = (heading: string) => guide.split('### ' + heading)[1].split('```ts')[1].split('```')[0];
  const galleryFiles = [...files.keys()];
  // The live pages share this split layout. Standalone controls use a smaller host.
  const pairedViews = resolve('gallery/src/autk-ui/paired-views.ts');
  const guideFiles = [
    'Share one setting between controls',
    'Add a field survey to an existing form', 'Connect existing dialogs and popovers',
    'Build a district inspector', 'Position an existing command panel', 'Bind an existing separator',
  ].map((heading, index) => {
    const file = resolve('gallery', 'guide-' + index + '.ts');
    files.set(file, snippet(heading));
    return file;
  });
  files.set(resolve('gallery', 'PLOT13.ts'), exampleSource('PLOT13', {}));
  const options: ts.CompilerOptions = {
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    strict: true,
    skipLibCheck: true,
    noEmit: true,
    types: ['vite/client', '@urban-toolkit/autk-db/vite/client'],
  };
  const host = ts.createCompilerHost(options);
  const read = host.readFile.bind(host);
  const exists = host.fileExists.bind(host);
  host.readFile = (path) => files.get(path) ?? read(path);
  host.fileExists = (path) => files.has(path) || exists(path);
  const program = ts.createProgram([...files.keys(), pairedViews], options, host);
  // Check symbol origins so the state list codec cannot stand in for the DOM list component.
  const checker = program.getTypeChecker();
  const covered = new Set<string>();
  function visit(node: ts.Node) {
    if (ts.isCallExpression(node) || ts.isNewExpression(node)) {
      const target = ts.isPropertyAccessExpression(node.expression) ? node.expression.name : node.expression;
      let symbol = checker.getSymbolAtLocation(target);
      if (symbol && symbol.flags & ts.SymbolFlags.Alias) symbol = checker.getAliasedSymbol(symbol);
      const origin = symbol?.valueDeclaration?.getSourceFile().fileName;
      if (symbol && origin && /autk-ui[\\/](src|dist)[\\/]/.test(origin)) {
        const prefix = /[\\/](state|coordination)[\\/]/.test(origin) ? 'ui.' : 'dom.';
        if (Object.hasOwn(prefix === 'ui.' ? ui : dom, symbol.name)) covered.add(prefix + symbol.name);
      }
    }
    ts.forEachChild(node, visit);
  }
  for (const file of galleryFiles) visit(program.getSourceFile(file)!);
  visit(program.getSourceFile(pairedViews)!);
  // Keep the guide-only calls visible when a lesson adopts a higher-level component.
  const galleryCalls = new Set(covered);
  for (const file of guideFiles) visit(program.getSourceFile(file)!);
  expect([...covered].filter(name => !galleryCalls.has(name)).sort()).toEqual([
    'dom.accordion', 'dom.bar', 'dom.bindDismissal', 'dom.bindField', 'dom.bindGrid', 'dom.bindModal',
    'dom.bindOverlay', 'dom.bindPopover', 'dom.bindPosition', 'dom.bindResize', 'dom.bindSegmented', 'dom.breadcrumb',
    'dom.checkbox', 'dom.dateInput', 'dom.drawer', 'dom.field', 'dom.fieldGroup', 'dom.guideBar', 'dom.iconButton', 'dom.keyValue', 'dom.list', 'dom.menu',
    'dom.multiSelect', 'dom.navigationIndex', 'dom.positionAnchored', 'dom.radioGroup', 'dom.rowAction',
    'dom.sizeState', 'dom.textInput', 'dom.tooltip', 'dom.trapFocus', 'ui.date',
  ]);
  expect(dom.switch).toBe(dom.switchControl);
  expect(Object.keys(dom).filter(name => name !== 'switch' && !covered.has('dom.' + name))).toEqual([]);
  expect(Object.keys(ui).filter(name => !covered.has('ui.' + name))).toEqual([]);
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

it('keeps the consolidated UI pages in stable numeric order with a short focus and an original analysis', () => {
  const pages = examples.filter(item => item.modules[0] === 'autk-ui');
  expect(pages.map(page => page.id)).toEqual([
    'UI01', 'UI02', 'UI03', 'UI04', 'UI05', 'UI06', 'UI07',
    'UI08', 'UI09', 'UI10', 'UI11', 'UI12',
  ]);
  for (const { id, baseId } of pages) {
    expect(examples.some(item => item.id === baseId && !item.modules.includes('autk-ui')), id).toBe(true);
    const focus = uiExcerpt(id)!;
    expect(focus.split('\n').length, id).toBeLessThanOrEqual(4);
    const copy = uiExampleSource(id)!;
    expect(copy, id).not.toMatch(/from ['"]\.|example-main|gallery-example|runExample/);
    expect(copy.replace(/\s+/g, ' '), id).toContain(focus.replace(/\s+/g, ' '));
  }
});
