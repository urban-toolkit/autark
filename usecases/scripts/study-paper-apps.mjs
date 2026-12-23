// Run from the repository root after make build. All Vite builds stay in memory.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { createCoordinateTransform, DEFAULT_WORKSPACE_CRS, lonLatToCrs } from '@urban-toolkit/autk-core';
import ts from 'typescript';
import { build, normalizePath } from 'vite';

const root = fileURLToPath(new URL('../', import.meta.url));
const apps = ['taxivis', 'urbane', 'pulse', 'chronicles', 'shadows'];

// Follow static imports once per page. Do not charge one page for another page's entry.
async function measure(plugins = []) {
  const { output } = await build({ root, plugins, logLevel: 'error', build: { write: false } });
  const chunks = new Map(output.filter((item) => item.type === 'chunk').map((chunk) => [chunk.fileName, chunk]));
  const sizes = new Map([...chunks].map(([name, chunk]) => [name, gzipSync(chunk.code).length]));
  const pages = {};
  for (const app of apps) {
    const page = normalizePath(resolve(root, 'src', app, 'main.html'));
    const entry = [...chunks.values()].find((chunk) => chunk.facadeModuleId === page);
    assert(entry, 'Missing page ' + page);
    const files = new Set();
    function visit(name) {
      if (files.has(name)) return;
      files.add(name);
      for (const dependency of chunks.get(name).imports) visit(dependency);
    }
    visit(entry.fileName);
    const modules = [...files].flatMap((name) => chunks.get(name).moduleIds);
    // Asset URL exports do not load the DB runtime or its worker.
    const runtimeModules = modules.filter(id => !id.includes('?url'));
    const packages = runtimeModules.flatMap((id) => id.match(/\/(autk(?:-\w+)?)\/dist\//)?.[1] ?? []);
    pages[app] = {
      files,
      initialPackages: [...new Set(packages)].sort(),
      gzipBytes: [...files].reduce((total, name) => total + sizes.get(name), 0),
    };
  }
  const common = [...sizes.keys()].filter((name) => apps.every((app) => pages[app].files.has(name)));
  const commonBytes = common.reduce((total, name) => total + sizes.get(name), 0);
  return { pages, commonBytes };
}

const config = ts.readConfigFile(resolve(root, 'tsconfig.json'), ts.sys.readFile);
const parsed = ts.parseJsonConfigFileContent(config.config, ts.sys, root);
const program = ts.createProgram(parsed.fileNames, parsed.options);
const checker = program.getTypeChecker();

// Attribute calls to the declaring package. Imported types and calls on app-owned
// adapters are separate from a direct call to the toolkit.
function inspectCalls(file) {
  const calls = new Map();
  const source = program.getSourceFile(file);
  assert(source, 'Missing TS source ' + file);
  function visit(node) {
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)) {
      const declaration = checker.getResolvedSignature(node)?.getDeclaration();
      const path = declaration?.getSourceFile().fileName;
      const pkg = path?.match(/\/(autk(?:-\w+)?)\/dist\//)?.[1];
      // Pulse intentionally declares a local structural interface to allow fake DBs.
      const adapter = declaration?.parent?.name?.text === 'HeatmapDbAdapter' && path === file;
      if (
        (pkg || adapter) &&
        (ts.isClassDeclaration(declaration.parent) || ts.isInterfaceDeclaration(declaration.parent))
      ) {
        const expr = node.expression;
        const name = declaration.parent.name.text + '.' + expr.name.text;
        const key = (pkg ?? 'HeatmapDbAdapter') + '/' + name;
        const line = source.getLineAndCharacterOfPosition(expr.getStart(source)).line + 1;
        if (!calls.has(key)) calls.set(key, []);
        calls.get(key).push(line);
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(source);
  return Object.fromEntries(calls);
}

// Strip type-only imports (including implicit ones) before counting importing files.
// Count the shared directory separately. A module reference does not imply execution.
function inventory(directory) {
  const dir = resolve(root, 'src', directory);
  const files = ts.sys.readDirectory(dir, ['.ts']).sort();
  const imports = {};
  const details = {};
  let registrations = 0;
  let lines = 0;
  for (const file of files) {
    const source = readFileSync(file, 'utf8');
    const lineCount = source.trimEnd().split('\n').length;
    lines += lineCount;
    const detail = (details[normalizePath(relative(dir, file))] = {
      lines: lineCount,
      exports: {},
      calls: inspectCalls(file),
    });
    const { outputText } = ts.transpileModule(source, {
      compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 },
    });
    const tree = ts.createSourceFile(file, outputText, ts.ScriptTarget.ES2020, true);
    function visit(node) {
      const call = ts.isCallExpression(node);
      if (call && node.expression.getText(tree) === 'registerPlot') registrations++;
      const specifier =
        call && node.expression.kind === ts.SyntaxKind.ImportKeyword ? node.arguments[0] : node.moduleSpecifier;
      if (specifier && ts.isStringLiteral(specifier) && !specifier.text.endsWith('.css')) {
        const name = specifier.text.match(/^@urban-toolkit\/(autk(?:-\w+)?)(?:\/|$)/)?.[1];
        if (name) {
          (imports[name] ??= new Set()).add(normalizePath(relative(dir, file)));
          const names = (detail.exports[name] ??= new Set());
          if (call) {
            const binding = node.parent.parent;
            if (ts.isVariableDeclaration(binding) && ts.isObjectBindingPattern(binding.name)) {
              for (const element of binding.name.elements)
                names.add((element.propertyName ?? element.name).text + ' (lazy)');
            } else names.add('import()');
          }
          for (const element of node.importClause?.namedBindings?.elements ?? [])
            names.add((element.propertyName ?? element.name).text);
        }
      }
      ts.forEachChild(node, visit);
    }
    visit(tree);
    detail.exports = Object.fromEntries(Object.entries(detail.exports).map(([pkg, names]) => [pkg, [...names]]));
  }
  const importers = Object.fromEntries(Object.entries(imports).map(([name, paths]) => [name, [...paths]]));
  return {
    files: files.length,
    lines,
    registrations,
    importingFiles: new Set(Object.values(importers).flat()).size,
    importers,
    details,
  };
}

// Build-only comparison. Fail if the relevant source changes.
function substitute(path, from, to) {
  return {
    name: 'study-import-timing',
    enforce: 'pre',
    transform(code, id) {
      if (id !== normalizePath(resolve(root, 'src', path))) return;
      if (!code.includes(from)) throw new Error('Review study transform for ' + path);
      return code.replaceAll(from, to);
    },
  };
}

function apiIndex(source) {
  const titles = {
    taxivis: 'TaxiVis',
    urbane: 'Urbane',
    'pulse': 'Urban Pulse',
    'chronicles': 'Urban Chronicles',
    shadows: 'Shadows',
    shared: 'Shared helpers',
  };
  const lines = [
    '# Autark API usage by source file',
    '',
    'Source inventory for the [application benchmarks](08-BENCHMARKS.md). Regenerate with `node usecases/scripts/study-paper-apps.mjs --markdown` after building the packages.',
    '',
    'The second column lists runtime imports after TypeScript removes type-only references. The third lists calls on named Autark classes and interfaces, with repeated call sites counted. A file can call a method on an object received from elsewhere without importing it. The JSON output includes line numbers.',
    '',
    'Constructors, free functions, object properties, callbacks and anonymous return types are outside the method counts. The Pulse heatmap adapter is labeled separately. A dash means no direct observation in that column. Source includes reference paths and files outside the live page. Counts measure call sites, independent of how often they run.',
    '',
    Object.values(titles)
      .map((title) => `[${title}](#${title.toLowerCase().replaceAll(' ', '-')})`)
      .join(' · '),
  ];
  for (const [app, info] of Object.entries(source)) {
    lines.push(
      '',
      '## ' + titles[app],
      '',
      '| File · TS lines | Runtime imports by package | Method calls by declaring type |',
      '| --- | --- | --- |',
    );
    for (const [path, detail] of Object.entries(info.details)) {
      const imports = Object.entries(detail.exports)
        .sort()
        .map(([pkg, names]) => '**' + pkg.replace('autk-', '') + '** ' + names.join(', '));
      const methods = new Map();
      for (const [key, sites] of Object.entries(detail.calls).sort()) {
        const [owner, method] = key.split('/')[1].split('.');
        if (!methods.has(owner)) methods.set(owner, []);
        methods.get(owner).push(method + (sites.length > 1 ? ' ×' + sites.length : ''));
      }
      const calls = [...methods].map(([owner, names]) => '**' + owner + '** ' + names.join(', '));
      lines.push(
        `| [${path}](../../usecases/src/${app}/${path}) · ${detail.lines} | ${imports.join('<br>') || '–'} | ${calls.join('<br>') || '–'} |`,
      );
    }
  }
  return lines.join('\n');
}

const source = Object.fromEntries([...apps, 'shared'].map((app) => [app, inventory(app)]));
if (process.argv.includes('--markdown')) {
  console.log(apiIndex(source));
} else {
  // Illustrate how a projected offset differs from a local UTM grid distance.
  const point = [-73.9712, 40.7831];
  const [x, y] = lonLatToCrs(DEFAULT_WORKSPACE_CRS, ...point);
  const toUtm = createCoordinateTransform(DEFAULT_WORKSPACE_CRS, 'EPSG:32618');
  const [east, north] = toUtm([x, y]);
  const distances = [300, 650].map((offset) => {
    const [e, n] = toUtm([x + offset, y]);
    return { offset, utm18nMeters: Math.hypot(e - east, n - north) };
  });
  const { pages, commonBytes } = await measure();
  // Shadows now uses ComputeRender for its initial preview.
  const lazyDatabase = await measure([
    // The in-memory experiment must defer both imports from the DB package.
    substitute('chronicles/data.ts', 'import { AutkDb, filterSql }', 'import type { AutkDb }'),
    substitute('chronicles/data.ts', 'function plotFilterSql(', 'async function plotFilterSql('),
    substitute('chronicles/data.ts', 'return filterSql(', "return (await import('@urban-toolkit/autk-db')).filterSql("),
    substitute('chronicles/data.ts', 'function queryMatchingLocations(', 'async function queryMatchingLocations('),
    substitute('chronicles/data.ts', 'function queryLotGeometryIds(', 'async function queryLotGeometryIds('),
    substitute('chronicles/data.ts', 'const predicate = plotFilterSql(', 'const predicate = await plotFilterSql('),
    substitute(
      'chronicles/data.ts',
      'const db = new AutkDb();',
      "const db = new (await import('@urban-toolkit/autk-db')).AutkDb();",
    ),
    // Remove the startup call to model opening the engine only for lot queries.
    substitute('chronicles/main.ts', '    initializeDatabase(),', '    Promise.resolve(true),'),
  ]);
  assert(pages.shadows.initialPackages.includes('autk-compute'));
  assert(pages['chronicles'].initialPackages.includes('autk-db'));
  assert(!lazyDatabase.pages['chronicles'].initialPackages.includes('autk-db'));

  const summary = Object.fromEntries(
    apps.map((app) => {
      const { initialPackages, gzipBytes } = pages[app];
      return [app, { initialPackages, gzipBytes }];
    }),
  );
  console.log(
    JSON.stringify(
      {
        source,
        projectionExample: { point, crs: DEFAULT_WORKSPACE_CRS, distances },
        summary,
        commonBytes,
        lazyDatabaseBytes: lazyDatabase.pages['chronicles'].gzipBytes,
      },
      null,
      2,
    ),
  );
}
