import '@urban-toolkit/autk-ui/styles.css';
import * as ui from '@urban-toolkit/autk-ui/dom';
import { onExampleDispose } from '../example';

const host = document.querySelector<HTMLElement>('#app')!;
const header = ui.bar({ brand: { title: 'District parks' } });
const summary = ui.panel({ title: 'Districts', subtitle: 'Sample data' });
const details = ui.panel();
const area = ui.stat({ label: 'North district', value: '8 km²' });
const districts = ['North', 'East', 'South', 'West'].map((label, index) => {
  const value = [8, 6, 3, 5][index] + ' km²';
  return ui.rowAction({
    label,
    detail: value,
    onClick() {
      area.label.textContent = label + ' district';
      release.regions.details.expand();
      area.value.textContent = value;
      for (const action of districts) action.element.setAttribute('aria-pressed', String(action === districts[index]));
    },
  });
});
summary.body.append(ui.list(districts).element);
districts[0].element.setAttribute('aria-pressed', 'true');
const grid = document.createElement('div');
grid.className = 'autk-grid-layout';
grid.style.height = '510px';
grid.append(header.element, summary.element, details.element);

const trigger = ui.button({ label: 'How is coverage measured?', onClick: () => hint.toggle() });
trigger.element.setAttribute('aria-haspopup', 'dialog');
const note = document.createElement('div');
note.textContent = 'Coverage includes public parks inside the district.';
note.className = 'autk-popover autk-popover-body';
note.setAttribute('role', 'dialog');
note.setAttribute('aria-label', 'Coverage method');
note.id = 'coverage-method';
trigger.element.setAttribute('aria-controls', note.id);
details.body.append(ui.stack([area, trigger]).element);
host.append(grid, note);

// Example focus
const release = ui.bindGrid(grid, {
  regions: {
    header,
    summary: { content: summary, minSize: 300 },
    details: {
      content: details,
      title: 'Park coverage',
      resizable: true,
      collapsible: true,
      minSize: 260,
    },
  },
  areas: ['header header', 'summary details'],
  columns: ['3fr', '2fr'],
  rows: ['auto', '1fr'],
  responsive: [
    {
      below: 620,
      areas: ['header', 'summary', 'details'],
      rows: ['auto', '1fr', '1fr'],
      regions: {
        summary: { minSize: 100 },
        details: { initiallyCollapsed: true, minSize: 180, snapPoints: [0.5, 0.75] },
      },
    },
  ],
});
const hint = ui.bindOverlay({
  element: note,
  anchor: trigger.element,
  placement: 'bottom-start',
  topLayer: true,
  focus: { trap: true },
  onOpenChange: (open) => trigger.element.setAttribute('aria-expanded', String(open)),
});
// End focus
trigger.element.setAttribute('aria-expanded', 'false');
onExampleDispose(() => {
  hint.dispose();
  trigger.dispose();
  release();
  districts.forEach((action) => action.dispose());
});
