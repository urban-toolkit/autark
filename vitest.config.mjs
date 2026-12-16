import { autarkDbAssets } from '@urban-toolkit/autk-db/vite';
import { defineConfig } from 'vitest/config';
import glsl from 'vite-plugin-glsl';

export default defineConfig({
  plugins: [glsl(), autarkDbAssets()],
  test: {
    include: ['autk*/test/**/*.test.ts', 'usecases/test/**/*.test.ts'],
    exclude: ['**/node_modules/**', '**/._*'],
  },
});
