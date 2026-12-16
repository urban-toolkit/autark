import type { Plugin } from 'vite';

/** Exposes self-hosted DuckDB worker and WASM URLs as virtual:autark-db-assets. */
export function autarkDbAssets(): Plugin;
