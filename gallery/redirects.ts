import type { Plugin } from 'vite';
import { examples } from './catalog.ts';
import { previousPages } from './previous-pages.ts';

/** Keep published bookmarks, including saved variants and workspace state. */
export function galleryRedirects(prefix = ''): Plugin {
    const redirects = new Map<string, string>();
    for (const { id, path } of examples) {
        const previous = previousPages[id];
        if (previous) redirects.set(previous, path);
    }

    return {
        name: 'gallery-redirects',
        configureServer(server) {
            server.middlewares.use((req, res, next) => {
                const { pathname, search } = new URL(req.url ?? '/', 'http://localhost');
                const root = '/' + prefix;
                const path = pathname.startsWith(root) && redirects.get(pathname.slice(root.length));
                if (!path) return next();
                res.writeHead(302, { Location: root + path + search });
                res.end();
            });
        },
        generateBundle() {
            for (const [fileName, path] of redirects) {
                // Both paths are two directories below the Gallery root.
                const target = '../../' + path;
                this.emitFile({
                    type: 'asset',
                    fileName,
                    source: `<!doctype html><html lang="en"><meta charset="utf-8">
<title>Autark Gallery</title><link rel="canonical" href="${target}">
<script>location.replace("${target}" + location.search + location.hash)</script>
<a href="${target}">Open this example</a></html>`,
                });
            }
        },
    };
}
