import '@urban-toolkit/autk-ui/styles.css';
import * as ui from '@urban-toolkit/autk-ui/dom';
import { onExampleDispose } from '../example';
import { Latest } from '@urban-toolkit/autk-ui';

const host = document.querySelector<HTMLElement>('#app')!;
const request = new Latest();
const loading = ui.loadingOverlay({ title: 'Checking districts' });
loading.hide();
const error = ui.errorToast();
const result = document.createElement('div');
// Example focus
const retry = ui.button({ label: 'Retry', onClick: () => run('Results') });
const empty = ui.emptyState({ title: 'No districts found', hint: 'Try a wider area.', action: retry });
const controls = ui.buttonGroup({
  label: 'Simulate a response',
  buttons: ['Results', 'Empty', 'Error'].map(label => ({ label, onClick: () => run(label) })),
});
// End focus
async function run(outcome: string) {
  const current = request.start();
  error.clear();
  loading.show();
  await new Promise(resolve => setTimeout(resolve, 850));
  if (!current()) return;
  loading.hide();
  if (outcome === 'Error') {
    error.show('Districts unavailable. Try again.');
    result.replaceChildren(retry.element);
    return;
  }
  empty.element.append(retry.element);
  const ready = ui.alert({ message: 'Two districts loaded.', tone: 'success' });
  result.replaceChildren(outcome === 'Results' ? ready.element : empty.element);
}
result.append(empty.element);
host.style.minHeight = '17rem';
host.append(controls.element, result, loading.element, error.element);
onExampleDispose(() => {
  request.cancel();
  controls.dispose();
  retry.dispose();
});
