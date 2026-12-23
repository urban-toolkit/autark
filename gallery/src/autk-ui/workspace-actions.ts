import '@urban-toolkit/autk-ui/styles.css';
import * as ui from '@urban-toolkit/autk-ui/dom';
import { onExampleDispose } from '../example';
const host = document.querySelector<HTMLElement>('#app')!;
const path = ui.breadcrumb([{ label: 'Workspace', href: '#app' }, { label: 'Access' }]);
const result = document.createElement('output');
function choose(label: string) { result.textContent = 'Scenario · ' + label; }
choose('Existing');
const items = ['Existing', 'Proposed', 'Difference'].map(label => ({ label, onClick: () => choose(label) }));
// Example focus
const scenario = ui.dropdownButton({ label: 'Scenario', items });
const commands = ui.menu({ label: 'Scenarios', items });
const reset = ui.iconButton({ label: 'Restore existing', icon: 'home', onClick: () => choose('Existing') });
const hint = ui.tooltip({ anchor: reset.element, text: 'Return to the existing scenario' });
const tools = ui.toolbar({ label: 'View', items: [scenario, reset, result] });
// End focus
host.append(ui.stack([path, tools, ui.section({ title: 'All scenarios', content: commands })]).element);
onExampleDispose(() => {
  for (const item of [scenario, commands, hint, reset]) item.dispose();
});
