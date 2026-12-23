import { resolve } from 'node:path';
import { defineConfig } from 'vite';

export default defineConfig({
  server: { hmr: false },
  optimizeDeps: { noDiscovery: true },
  // Regular runs exercise built exports. Coverage needs the original TypeScript modules.
  resolve: { alias: process.env.AUTK_BROWSER_COVERAGE ? [
    { find: /^@urban-toolkit\/autk-ui$/, replacement: resolve('src/index.ts') },
    { find: /^@urban-toolkit\/autk-ui\/dom$/, replacement: resolve('src/dom.ts') },
  ] : [] },
});
