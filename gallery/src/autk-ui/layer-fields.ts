import '@urban-toolkit/autk-ui/styles.css';
import * as ui from '@urban-toolkit/autk-ui/dom';
import { onExampleDispose } from '../example';
import { choices, date, flag, integer, text } from '@urban-toolkit/autk-ui';

const host = document.querySelector<HTMLElement>('#app')!;
const view = choices({
  name: text({ fallback: 'Canopy' }), day: date({ fallback: '2026-06-21' }),
  color: text({ fallback: '#137967' }), opacity: integer({ min: 0, max: 100, fallback: 75 }),
  visible: flag(), labels: flag(),
});
// Example focus
const name = ui.textInput(view, 'name', { label: 'Layer', commit: 'input' });
const day = ui.dateInput(view, 'day', { label: 'Survey date' });
const color = ui.colorInput(view, 'color', { label: 'Fill' });
const opacity = ui.numberInput(view, 'opacity', { label: 'Opacity (%)', min: 0, max: 100 });
const visible = ui.switch(view, 'visible', { label: 'Show layer' });
const labels = ui.checkbox(view, 'labels', { label: 'Labels', disabled: state => !state.visible });
// End focus
const fields = ui.fieldGroup({ label: 'Layer properties', fields: [
  ui.row([ui.field({ label: 'Layer', input: name.input }), ui.field({ label: 'Survey date', input: day.input })]),
  ui.row([ui.field({ label: 'Fill', input: color.input }), ui.field({ label: 'Opacity (%)', input: opacity.input })]),
  ui.row([visible, labels]),
] });
const summary = document.createElement('output');
function render() {
  const { name, day, visible, labels, opacity, color } = view.value;
  summary.textContent = [name, day, color, visible ? opacity + '%' : 'Hidden', visible && labels && 'Labeled'].filter(Boolean).join(' · ');
}
render();
const off = view.onChange(render);
host.append(ui.stack([fields, summary]).element);
onExampleDispose(() => {
  off();
  for (const control of [name, day, color, opacity, visible, labels]) control.dispose();
});
