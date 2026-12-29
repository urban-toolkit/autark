import { runExample } from '../example';
import { linkedCharts } from './linked-charts';

void runExample(async () => {
    await linkedCharts(document.querySelector('canvas')!,
        document.getElementById('plotScatter')!, document.getElementById('plotHistogram')!);
});
