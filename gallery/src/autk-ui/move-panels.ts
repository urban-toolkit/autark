import '@urban-toolkit/autk-ui/styles.css';
import * as ui from '@urban-toolkit/autk-ui/dom';
import { onExampleDispose } from '../example';

const host = document.querySelector<HTMLElement>('#app')!;
host.style.height = '560px';
const notes = document.createElement('textarea');
notes.rows = 6;
notes.className = 'autk-input';
const summary = ui.grid({
  columns: 2,
  children: [ui.stat({ label: 'Parks', value: '14' }), ui.stat({ label: 'Area', value: '5 km²' })],
});

// Example focus
const layout = ui.bindWorkspace(host, {
  desktop: { right: { width: 320, resizable: true, collapsible: true } },
  mobile: { below: 700, inspector: { initiallyCollapsed: false } },
  panels: {
    notes: { content: ui.field({ label: 'District notes', input: notes }), desktop: 'background' },
    summary: { content: summary, label: 'District summary', desktop: 'right', movable: true },
  },
});
const initial = layout.getState();
const reset = ui.button({ label: 'Restore layout', onClick: () => layout.restore(initial) });
// End focus
host.before(reset.element);
onExampleDispose(() => {
  reset.dispose();
  layout.dispose();
  summary.dispose();
});
