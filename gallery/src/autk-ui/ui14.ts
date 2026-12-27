import '@urban-toolkit/autk-ui/styles.css';
import * as ui from '@urban-toolkit/autk-ui/dom';
import { onExampleDispose } from '../example';
import { choices, choice, integer, text } from '@urban-toolkit/autk-ui';

const host = document.querySelector<HTMLElement>('#app')!;
const view = choices({
  note: text({ fallback: 'First draft' }), weight: integer({ min: 0, max: 100, fallback: 40 }),
  tab: choice(['Edit', 'Preview'], 'Edit'), units: choice(['m', 'km'], 'm'),
});
// Example focus
const note = document.createElement('textarea');
note.className = 'autk-input';
const offNote = ui.bindField(view, 'note', {
  element: note, commit: 'input', read: () => note.value, write: value => { note.value = value; },
});
// End focus
const input = document.createElement('input');
const readout = document.createElement('output');
const offWeight = ui.bindRange(view, 'weight', { label: 'Weight', input, readout, min: 0, max: 100 });
const caption = document.createElement('span');
caption.textContent = 'Weight';
const weight = ui.controlRow({ leading: caption, content: input, value: readout });
function nativeButton(label: string) {
  const button = document.createElement('button');
  button.type = 'button';
  button.textContent = label;
  return button;
}
const entries = view.fields.units.options.map(value => ({ value, button: nativeButton(value) }));
const units = ui.row(entries.map(entry => entry.button)).element;
units.className = 'autk-segmented';
units.setAttribute('role', 'group');
units.setAttribute('aria-label', 'Distance unit');
const offUnits = ui.bindSegmented({
  entries, pick: value => view.set('units', value),
  state: value => ({ pressed: view.value.units === value }), subscribe: sync => view.onChange(sync),
});
const preview = document.createElement('output');
function render() { preview.textContent = [view.value.note, view.value.weight, view.value.units].join(' · '); }
render();
const off = view.onChange(render);
const panels = { Edit: ui.field({ label: 'Note', input: note }).element, Preview: preview };
const tablist = document.createElement('div');
tablist.className = 'autk-tablist';
const offTabs = ui.bindTabs(view, 'tab', {
  tablist, label: 'Draft', tab(value) {
    const button = nativeButton(value);
    button.className = 'autk-tab';
    tablist.append(button);
    return { button, panel: panels[value] };
  },
});
host.append(ui.stack([units, weight, tablist, panels.Edit, preview]).element);
onExampleDispose(() => [offNote, offWeight, offUnits, offTabs, off].forEach(stop => stop()));
