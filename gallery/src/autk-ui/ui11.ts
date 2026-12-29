import '@urban-toolkit/autk-ui/styles.css';
import * as ui from '@urban-toolkit/autk-ui/dom';
import { onExampleDispose, runExample } from '../example';

function compare(host: HTMLElement, rows: ReturnType<typeof districtRows>, highlight: (ids: import('@urban-toolkit/autk-core').AutkId[]) => void) {
    const district = ui.stat({ label: 'District', value: '' });
    const median = ui.stat({ label: 'Median area', value: '' });
    const metrics = ui.kpiGrid([district, median]);
    const summary = ui.keyValue([{ label: 'Grouping', value: '2020 community districts (CDTA)' }]);
    const actions = rows.map(row => ui.rowAction({
        label: row.code, detail: row.median, onClick: () => select(row.code),
    }));
    // Example focus
    const comparison = ui.table({
        caption: 'Neighborhood area', columns: ['District', 'Count', 'Median'],
        rows: rows.map(row => [row.code, row.ids.length, row.median]),
    });
    // End focus
    const details = ui.accordion([
        { title: 'Compare districts', content: comparison },
        { title: 'Highlight a district', content: ui.list(actions) },
    ]);
    function select(code: string) {
        const row = rows.find(item => item.code === code);
        if (!row) return;
        district.value.textContent = row.code + ' · ' + row.ids.length;
        median.value.textContent = row.median;
        highlight(row.ids);
    }
    host.append(metrics.element, summary.element, details.element);
    select('MN06');
    onExampleDispose(() => actions.forEach(item => item.dispose()));
    return select;
}

// Gallery
import { districtPlot } from '../autk-plot/district-plot';
import { districtRows } from './district-rows';
void runExample(async () => {
    let select: (code: string) => void;
    const view = await districtPlot(code => select(code));
    select = compare(document.getElementById('comparison')!, districtRows(view.collection), view.highlight);
});
