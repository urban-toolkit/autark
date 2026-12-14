import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

export const browserGlobals = {
  '@urban-toolkit/autk-core': 'autkCore',
  '@urban-toolkit/autk-map': 'autkMap',
  '@urban-toolkit/autk-db': 'autkDb',
  '@urban-toolkit/autk-compute': 'autkCompute',
  '@urban-toolkit/autk-plot': 'autkPlot',
  '@urban-toolkit/autk-ui': 'autkUi',
  '@urban-toolkit/autk': 'autk',
};

/** One packaging policy for all workspace builds; core is external in every dependent format. */
export function packageFormats(directory) {
  const manifest = JSON.parse(readFileSync(resolve(directory, 'package.json'), 'utf8'));
  const name = manifest.name.split('/').at(-1);
  const format = process.env.AUTK_BUILD_FORMAT ?? 'es';
  if (format !== 'es' && format !== 'umd') throw new Error(`Unsupported package build format: ${format}`);
  const nodeDb = name === 'autk-db' && process.env.AUTK_DB_TARGET === 'node';
  const dependencies = Object.keys(manifest.dependencies ?? {});
  return {
    name: 'autark-package-formats',
    config() {
      return {
        ...(name === 'autk-db' && format === 'umd' ? { define: { 'import.meta.url': '__autkModuleUrl' } } : {}),
        build: {
          emptyOutDir: process.env.AUTK_BUILD_FIRST === '1' && !process.argv.includes('--watch'),
          lib: {
            ...((name === 'autk' || name === 'autk-ui') && format === 'umd' ? { entry: resolve(directory, 'src/index.ts') } : {}),
            name: browserGlobals[manifest.name],
            formats: [format],
            fileName: (_format, entry) => {
              if (format === 'umd') return `${name}.umd.cjs`;
              if (name === 'autk-db') return `${nodeDb ? 'node' : 'browser'}.js`;
              if (name === 'autk' || name === 'autk-ui') return `${entry}.js`;
              return `${name}.js`;
            },
          },
          rollupOptions: {
            external: id => dependencies.some(dependency =>
              (id === dependency || id.startsWith(`${dependency}/`))
              && (format !== 'umd' || dependency.startsWith('@urban-toolkit/'))),
            output: {
              globals: browserGlobals,
              ...(format === 'umd' ? { banner: '/*! Bundled third-party licenses: see THIRD_PARTY_NOTICES.txt. */' } : {}),              ...(name === 'autk-db' && format === 'umd' ? {
                intro: 'const __autkModuleUrl = typeof document !== "undefined" ? document.currentScript?.src : undefined;',
              } : {}),
            },
          },
        },
      };
    },
    generateBundle(_options, bundle) {
      const notices = new Map();
      const inspected = new Set();
      for (const chunk of Object.values(bundle)) {
        if (chunk.type !== 'chunk') continue;
        for (const id of Object.keys(chunk.modules)) {
          const bundled = id.replaceAll('\\', '/').match(/\/(?:@urban-toolkit\/)?(autk-(?:core|map|db|plot|compute|ui))\/(?:src|dist)\//)?.[1];
          if (bundled && bundled !== name) this.error(`${name}: must not embed ${bundled} in ${format} output`);
          if (format !== 'umd' || !id.includes('node_modules') || id.startsWith('\u0000')) continue;
          let directory = dirname(id.split('?')[0]);
          while (!inspected.has(directory)) {
            inspected.add(directory);
            const path = resolve(directory, 'package.json');
            if (existsSync(path)) {
              const dependency = JSON.parse(readFileSync(path, 'utf8'));
              if (dependency.name) {
                const texts = readdirSync(directory).filter(file => /^(?:licen[cs]e|notice|copying)(?:$|[.-])/i.test(file) && statSync(resolve(directory, file)).isFile()).sort()
                  .map(file => `${file}\n${readFileSync(resolve(directory, file), 'utf8')}`).join('\n\n');
                notices.set(`${dependency.name}@${dependency.version}`, `${dependency.name}@${dependency.version} (${dependency.license ?? 'see license text'})\n${texts}`);
                break;
              }
            }
            const parent = dirname(directory);
            if (parent === directory) break;
            directory = parent;
          }
        }
        if (!chunk.isEntry) continue;
        if (format === 'es') {
          // Native synchronous ESM loading preserves default imports and one runtime identity.
          this.emitFile({ type: 'asset', fileName: chunk.fileName.replace(/\.js$/, '.cjs'), source:
            `module.exports = require('./${chunk.fileName}');\n` });
        }
      }
      if (format === 'umd') {
        this.emitFile({ type: 'asset', fileName: 'THIRD_PARTY_NOTICES.txt', source:
          [...notices.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([, text]) => text).join('\n\n---\n\n') || 'No third-party code is bundled in this entry.\n' });
      }
    },
  };
}
