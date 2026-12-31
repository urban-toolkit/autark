import type { Plugin } from 'vite';
import { examples } from './catalog.ts';
import { previousNumericUi, previousUi, previousPages } from './previous-pages.ts';

/** Keep published bookmarks, including saved variants and workspace state. */
export function galleryRedirects(prefix = ''): Plugin {
    const redirects = new Map<string, string>();
    const paths = new Map(examples.map(({ id, path }) => [id, path]));
    for (const [id, previous] of Object.entries(previousPages)) {
        redirects.set(previous, paths.get(previousUi[id] ?? id)!);
    }
    for (const [oldId, currentId] of Object.entries(previousNumericUi)) {
        if (!paths.has(oldId)) redirects.set('src/autk-ui/' + oldId.toLowerCase() + '.html', paths.get(currentId)!);
    }

    redirects.set('src/autk-map/map22.html', paths.get('MAP20')!);
    redirects.set('src/autk-map/map23.html', paths.get('MAP21')!);

    return {
        name: 'gallery-redirects',
        // Only a saved parameter can distinguish a reused numeric URL from the new lesson.
        transformIndexHtml(html, context) {
            const id = context.filename.split('/').pop()!.split('.')[0].toUpperCase();
            const taxi = ['area', 'areas', 'flows', 'arrows', 'endpoint', 'regions', 'hours'];
            const routes: Record<string, [string[], string][]> = {
                UI05: [[['cam'], 'ui04']],
                UI06: [[['cam'], 'ui04']],
                UI07: [[taxi, 'ui06']],
                UI08: [[['brushed', 'sel', 'box', 'brush', 'hideLayer', 'cam'], 'ui02'], [taxi, 'ui06']],
                UI10: [[taxi, 'ui06']],
            };
            if (id === 'UI12') {
                const legends = ['category', 'category-short', 'sequential', 'diverging'];
                return [{ tag: 'script', injectTo: 'head-prepend', children:
                    'if (' + JSON.stringify(legends) + '.includes(new URLSearchParams(location.search).get("variant")))' +
                    ' location.replace("ui11.html" + location.search + location.hash);' }];
            }
            if (!routes[id]) return html;
            return [{ tag: 'script', injectTo: 'head-prepend', children:
                '(() => { const state = new URLSearchParams(location.hash.slice(1));' +
                ' const match = ' + JSON.stringify(routes[id]) + '.find(([keys]) => keys.some(key => state.has(key)));' +
                ' if (match) location.replace(match[1] + ".html" + location.search + location.hash); })();' }];
        },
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
