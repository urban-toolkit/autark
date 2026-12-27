import '@urban-toolkit/autk-ui/styles.css';
import * as ui from '@urban-toolkit/autk-ui/dom';
import { onExampleDispose } from '../example';

const host = document.querySelector<HTMLElement>('#app')!;
const panel = ui.panel({ title: 'Compare districts' });
const handle = document.createElement('div');
handle.className = 'autk-resize-handle';
handle.dataset.edge = 'right';
panel.element.style.position = 'relative';
panel.element.style.maxWidth = '100%';
panel.element.append(handle);
host.append(panel.element);

const scenario = document.createElement('div');
scenario.className = 'autk-segmented';
const result = document.createElement('output');
for (const name of ['Existing', 'Proposed', 'Difference']) {
  const button = document.createElement('button');
  button.type = 'button';
  button.textContent = name;
  button.onclick = () => {
    for (const sibling of scenario.querySelectorAll('button')) {
      sibling.setAttribute('aria-pressed', String(sibling === button));
    }
    result.value = name;
  };
  scenario.append(button);
}
scenario.querySelector('button')!.click();
const reset = ui.button({ label: 'Reset scenario', onClick: () => scenario.querySelector('button')!.click() });
const tools = ui.row([scenario, reset]);
panel.body.append(tools.element, result);

// Example focus
const releaseSelection = ui.bindCompactSelection(scenario, {
  label: 'Scenario',
  container: panel.element,
  below: 400,
});
const releaseTools = ui.bindOverflow(tools.element, {
  items: [{ element: scenario, priority: 1 }, reset],
});
// Remember deliberate resizes even if a narrow screen temporarily limits the panel.
const preferences = ui.contentSizes({ sizeKey: 'gallery.adaptive-controls' });
const size = ui.sizeState({ initialSize: preferences.width(), onSizeChange: preferences.saveWidth });
function range() {
  const available = Math.max(0, host.clientWidth - 28);
  return { available, min: Math.min(240, available), max: available, value: panel.element.offsetWidth };
}
const resize = ui.bindResize(handle, {
  edge: 'right',
  label: 'Panel width',
  bounds: () => size.bounds(range()),
  onResize(width) {
    size.resize(width, range());
    panel.element.style.width = size.bounds(range()).value + 'px';
  },
});
const releaseHost = ui.bindResponsive(host, () => {
  panel.element.style.width = size.bounds(range()).value + 'px';
});
const releaseSize = ui.bindResponsive(panel.element, ({ width }) => {
  panel.setSubtitle(width + ' px');
  resize.sync();
});
// End focus
onExampleDispose(() => {
  releaseHost();
  releaseSize();
  resize.dispose();
  releaseTools();
  releaseSelection();
  reset.dispose();
  panel.dispose();
});
