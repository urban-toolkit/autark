import '@urban-toolkit/autk-ui/styles.css';
import * as ui from '@urban-toolkit/autk-ui/dom';
import { onExampleDispose, runExample } from '../example';

function compare(host: HTMLElement, rows: ReturnType<typeof districtRows>,
    highlight: (ids: import('@urban-toolkit/autk-core').AutkId[]) => void) {
    const district = ui.stat({ label: 'District', value: '' });
    const count = ui.stat({ label: 'Neighborhoods', value: '' });
    const median = ui.stat({ label: 'Median area', value: '' });
    const metrics = ui.kpiGrid([district, count, median]);
    const buttons = rows.map(row => ui.button({ label: row.code, onClick: () => {
        select(row.code);
        details.back();
    } }));
    const comparison = ui.table({
        caption: 'Neighborhood area', columns: ['District', 'Count', 'Median'],
        rows: rows.map((row, index) => [buttons[index], row.ids.length, row.median]),
    });
    // Example focus
    const details = ui.navDetail({
        label: 'Compare districts', title: 'All districts', content: comparison, backLabel: 'Summary',
    });
    // End focus
    const panel = ui.panel({ fitContent: true });
    panel.body.append(ui.stack([metrics, details]).element);
    host.append(panel.element);
    function select(code: string) {
        const row = rows.find(item => item.code === code);
        if (!row) return;
        district.value.textContent = row.code;
        count.value.textContent = String(row.ids.length);
        median.value.textContent = row.median;
        highlight(row.ids);
    }
    select('MN06');
    onExampleDispose(() => {
        for (const item of [...buttons, metrics, details, panel]) item.dispose();
    });
    return select;
}

// Gallery
import { pairedViews } from './paired-views';
import { districtPlot } from '../autk-plot/district-plot';
import { districtRows } from './district-rows';
void runExample(async () => {
    pairedViews();
    let select: (code: string) => void;
    const view = await districtPlot(code => select(code));
    select = compare(document.getElementById('comparison')!, districtRows(view.collection), view.highlight);
});
