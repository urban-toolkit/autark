import { autarkDbAssets } from '@urban-toolkit/autk-db/vite';
import { defineConfig } from 'vitest/config';
import { suiteFiles } from './test/catalog.mjs';
import glsl from 'vite-plugin-glsl';

export default defineConfig({
  plugins: [glsl(), autarkDbAssets()],
  test: {
    include: suiteFiles('vitest/node'),
    exclude: ['**/node_modules/**', '**/._*'],
    coverage: {
      provider: 'v8',
      include: ['autk*/src/**/*.ts', 'usecases/src/**/*.ts', 'gallery/src/**/*.ts'],
      exclude: ['**/*.d.ts', '**/node_modules/**', '**/._*'],
      reportsDirectory: '.cache/tests/coverage/node',
      reporter: ['json', 'json-summary', 'text-summary'],
    },
  },
});
