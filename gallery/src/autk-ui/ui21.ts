import '@urban-toolkit/autk-ui/styles.css';
import * as ui from '@urban-toolkit/autk-ui/dom';
import { onExampleDispose } from '../example';

const host = document.querySelector<HTMLElement>('#app')!;
const height = document.createElement('input');
height.type = 'number';
height.required = true;
height.min = '1';
height.className = 'autk-input';
const original = 45;
let proposed = 80;

// Example focus
const editor = ui.editSummary({
  label: 'Proposed height',
  summary: () => proposed + ' m',
  editor: ui.editProperties([{ label: 'Height (m)', input: height }]),
  begin() { height.value = String(proposed); },
  apply() {
    if (!height.reportValidity()) return false;
    proposed = height.valueAsNumber;
  },
});
function compare() {
  const change = proposed - original;
  const comparison = ui.resultComparison({
    baseline: { label: 'Existing', value: original + ' m' },
    proposed: { label: 'Proposed', value: proposed + ' m' },
    change: { label: 'Change', value: (change > 0 ? '+' : '') + change + ' m' },
  });
  views.push({ title: 'Height comparison', content: comparison }, actions.actions[0].element);
}
const actions = ui.actionList({
  label: 'Building actions',
  items: [{ label: 'Compare heights', onClick: compare }],
});
const views = ui.navStack({ title: 'Building 1428', content: ui.stack([editor, actions]) });
const detail = ui.navDetail({
  label: 'Building 1428', title: 'Design', backLabel: 'District', content: views,
});
const district = ui.resultSummary({ label: 'Study area', value: '12.4 ha', details: detail });
// End focus
host.append(district.element);
onExampleDispose(() => {
  detail.dispose();
  views.dispose();
  actions.dispose();
  editor.dispose();
});
