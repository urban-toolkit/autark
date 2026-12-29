import { AutkMap } from '@urban-toolkit/autk-map';
import { exampleVariant, runExample } from '../example';
import { berlin } from './berlin';

async function main() {
    const map = new AutkMap(document.querySelector('canvas')!, { showUi: { legend: true } });
    const applyColoring = await berlin(map);
    const initialVariant = exampleVariant('Coloring', {
        category: 'Boroughs',
        'category-short': 'Area classes',
        sequential: 'Sequential',
        diverging: 'Diverging',
    }, 'variant', applyColoring);

    applyColoring(initialVariant);
    map.fitBounds();
    map.draw();
}
void runExample(main);
