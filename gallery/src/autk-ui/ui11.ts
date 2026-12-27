import '@urban-toolkit/autk-ui/styles.css';
import * as ui from '@urban-toolkit/autk-ui/dom';
import { onExampleDispose } from '../example';
const host = document.querySelector<HTMLElement>('#app')!;
const rows = [{ name: 'North', score: 81 }, { name: 'South', score: 64 }];
const district = ui.stat({ label: 'District', value: rows[0].name });
const score = ui.stat({ label: 'Access score', value: String(rows[0].score) });
const metrics = ui.kpiGrid([district, score]);
const about = ui.keyValue([{ label: 'Travel mode', value: 'Walk' }, { label: 'Minutes', value: 15 }]);
const actions = rows.map(item => ui.rowAction({
  label: item.name, detail: String(item.score),
  onClick() {
    district.value.textContent = item.name;
    score.value.textContent = String(item.score);
  },
}));
// Example focus
const comparison = ui.table({
  caption: 'Walking access', columns: ['District', 'Score'],
  rows: rows.map(item => [item.name, item.score]),
});
const details = ui.accordion([
  { title: 'Choose a district', open: true, content: ui.list(actions) },
  { title: 'Compare scores', content: comparison },
]);
// End focus
host.append(ui.stack([metrics, about, details]).element);
onExampleDispose(() => actions.forEach(action => action.dispose()));
