import { runExample } from '../example';
import { salzburgMap, BUILDINGS, DISTRICTS } from './salzburg';

async function main() {
    const map = await salzburgMap();
    for (const [id, layer] of [['opacity', BUILDINGS], ['district-opacity', DISTRICTS]]) {
        const slider = document.querySelector<HTMLInputElement>(`#${id}`)!;
        const output = document.querySelector<HTMLOutputElement>(`#${id}-value`)!;
        const updateOpacity = () => {
            map.updateRenderInfo(layer, { opacity: slider.valueAsNumber });
            output.value = `${Math.round(slider.valueAsNumber * 100)}%`;
            slider.setAttribute('aria-valuetext', output.value);
        };
        updateOpacity();
        slider.addEventListener('input', updateOpacity);
        slider.disabled = false;
    }

    const borders = document.querySelector<HTMLInputElement>('#show-borders')!;
    const updateBorder = () => map.updateRenderInfo(DISTRICTS, { showBorders: borders.checked });
    updateBorder();
    borders.addEventListener('change', updateBorder);
    borders.disabled = false;
    map.draw();
}
void runExample(main);
