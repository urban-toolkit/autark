import { runExample } from '../example';
import { MapEvent } from '@urban-toolkit/autk-map';
import { PlotEvent } from '@urban-toolkit/autk-plot';
import { neighborhoodPlot } from './neighborhood-plot';

void runExample(async () => {
    const { map, plot } = await neighborhoodPlot();
    map.events.on(MapEvent.CLICK, ({ kind, selection }) => { if (kind === 'feature') plot.setSelection(selection); });
    plot.events.on(PlotEvent.BRUSH, ({ selection }) => map.setSelection('neighborhoods', selection));
});
