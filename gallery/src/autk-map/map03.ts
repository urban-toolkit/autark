import { AutkMap } from '@urban-toolkit/autk-map';
import { onExampleDispose, runExample } from '../example';
import { renderMilton } from './milton';

async function main() {
    const map = new AutkMap(document.querySelector('canvas')!, { showUi: false });
    onExampleDispose(() => map.destroy());
    map.style.setPredefinedStyle('apple');
    await map.init();
    const { counts, showLayers } = await renderMilton(map, `${import.meta.env.BASE_URL}data/`);
    for (const [key, value] of Object.entries(counts)) {
        document.getElementById(key)!.textContent = String(value);
    }
    const forecast = document.querySelector<HTMLInputElement>('#show-forecast')!;
    const times = document.querySelector<HTMLInputElement>('#show-times')!;
    function update() {
        showLayers(forecast.checked, times.checked);
        document.querySelector('#map-help')!.textContent = times.checked
            ? 'Hover over a marker for its time (day/month, UTC) · Scroll to zoom'
            : 'Hover over the track for storm intensity · Scroll to zoom';
        document.querySelector('#map-status')!.textContent = forecast.checked
            ? 'Recorded and forecast' : 'Recorded track only';
    }
    for (const input of [forecast, times]) {
        input.disabled = false;
        input.addEventListener('change', update);
    }
    update();
    map.draw();
}

void runExample(main, true);
