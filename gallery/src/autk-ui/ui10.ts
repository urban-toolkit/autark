import '@urban-toolkit/autk-ui/styles.css';
import * as ui from '@urban-toolkit/autk-ui/dom';
import { onExampleDispose } from '../example';
import { choice, choices, interval, list } from '@urban-toolkit/autk-ui';

const host = document.querySelector<HTMLElement>('#app')!;
const view = choices({
  mode: choice(['Existing', 'Proposed'], 'Existing'),
  layers: list(choice(['Roads', 'Trees', 'Buildings'], 'Trees'), ['Trees']),
  hours: interval({ min: 0, max: 24, fallback: [8, 18] }),
});
// Example focus
const mode = ui.radioGroup(view, 'mode', { label: 'Scenario' });
const layers = ui.toggles(view, 'layers', { label: 'Layers', text: value => value });
const hours = ui.rangeInterval(view, 'hours', { label: 'Hours', min: 0, max: 24 });
const scenario = ui.select(view, 'mode', { label: 'Scenario' });
const selection = ui.multiSelect(view, 'layers', { label: 'Layers' });
// End focus
const panes = ui.split({ collapseBelow: 560, children: [
  ui.section({ title: 'Filters', content: ui.stack([mode, layers, hours]) }),
  ui.section({ title: 'Same state', content: ui.stack([
    ui.field({ label: 'Scenario', input: scenario.element }),
    ui.field({ label: 'Layers', input: selection.element }),
  ]) }),
] });
host.append(panes.element);
onExampleDispose(() => {
  for (const item of [mode, layers, hours, scenario, selection, panes]) item.dispose();
});
