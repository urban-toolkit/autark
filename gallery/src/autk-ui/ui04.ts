import '@urban-toolkit/autk-ui/styles.css';
import * as ui from '@urban-toolkit/autk-ui/dom';
import { onExampleDispose, runExample } from '../example';

function pin(host: HTMLElement, rows: ReturnType<typeof districtRows>) {
    const stage = host.firstElementChild as HTMLElement;
    const layout = ui.floatingLayout({ stage });
    const trigger = ui.button({ label: 'District', onClick: () => inspector.setOpen(true) });
    const bar = ui.bar({ items: [trigger.element] });
    const guide = ui.guideBar({ defaultText: 'Median area' });
    layout.slots.topLeft.append(bar.element);
    layout.slots.bottomCenter.append(guide.element);
    // Example focus
    const inspector = ui.drawer({ title: 'District', open: false, escape: true,
        onOpenChange: open => { if (!open) trigger.element.focus({ preventScroll: true }); },
    });
    // End focus
    layout.element.append(inspector.element);
    host.append(layout.element);
    function show(code: string, open = true) {
        const row = rows.find(item => item.code === code);
        if (!row) return;
        trigger.element.textContent = row.code;
        inspector.setTitle(row.code);
        const count = row.ids.length;
        inspector.body.replaceChildren(ui.keyValue([
            { label: 'Neighborhoods', value: count }, { label: 'Median area', value: row.median },
        ]).element);
        guide.setHint(code + ' · ' + row.median);
        if (open) {
            inspector.setOpen(true);
            inspector.closeButton.focus({ preventScroll: true });
        }
    }
    show('MN06', false);
    onExampleDispose(() => { for (const part of [trigger, bar, guide, inspector, layout]) part.dispose(); });
    return show;
}

// Gallery
import { districtPlot } from '../autk-plot/district-plot';
import { districtRows } from './district-rows';
void runExample(async () => {
    let show: (code: string) => void;
    const view = await districtPlot(code => show(code));
    const stage = document.querySelector<HTMLElement>('.map-stage')!;
    show = pin(stage, districtRows(view.collection));
});
