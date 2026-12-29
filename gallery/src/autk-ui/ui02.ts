import '@urban-toolkit/autk-ui/styles.css';
import * as ui from '@urban-toolkit/autk-ui/dom';
import { onExampleDispose, runExample } from '../example';
import { AutkMap, MapEvent } from '@urban-toolkit/autk-map';
import { AutkPlot, PlotEvent } from '@urban-toolkit/autk-plot';
import type { AutkId } from '@urban-toolkit/autk-core';
import { linked } from '@urban-toolkit/autk-ui';

function link(host: HTMLElement, map: AutkMap, plot: AutkPlot) {
    // Example focus
    const selected = linked<AutkId[]>({ initial: [] });
    selected.connect('plot', ids => plot.setSelection(ids));
    selected.connect('map', ids => map.setSelection('neighborhoods', ids));
    // End focus
    map.events.on(MapEvent.CLICK, e => {
        if (e.kind === 'feature') selected.publish(e.selection, 'map');
    });
    plot.events.on(PlotEvent.BRUSH, e => selected.publish(e.selection, 'plot'));
    const clear = ui.button({ label: 'Clear selection', onClick: () => selected.publish([]) });
    const status = document.createElement('output');
    selected.connect('summary', ids => {
        clear.element.disabled = !ids.length;
        status.value = ids.length ? ids.length + ' selected' : 'All neighborhoods';
    });
    host.append(clear.element, status);
    onExampleDispose(clear.dispose);
}

// Gallery
import { neighborhoodPlot } from '../autk-plot/neighborhood-plot';
void runExample(async () => {
    const { map, plot } = await neighborhoodPlot();
    link(document.getElementById('tools')!, map, plot);
});
