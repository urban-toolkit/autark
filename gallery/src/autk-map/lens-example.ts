import { MapEvent, type AutkMap } from '@urban-toolkit/autk-map';
import { onExampleDispose } from '../example';

export function rasterOpacity(map: AutkMap, layers: string[]) {
    const slider = document.querySelector<HTMLInputElement>('#opacity')!;
    const label = document.querySelector<HTMLOutputElement>('#opacity-value')!;
    const apply = () => {
        const opacity = slider.valueAsNumber;
        label.value = Math.round(opacity * 100) + '%';
        slider.setAttribute('aria-valuetext', label.value);
        for (const id of layers) map.updateRenderInfo(id, { opacity });
    };
    slider.disabled = false;
    slider.oninput = apply;
    apply();
    onExampleDispose(() => { slider.oninput = null; });
    return () => {
        slider.value = slider.defaultValue;
        slider.dispatchEvent(new Event('input', { bubbles: true }));
    };
}

export function resetLenses(map: AutkMap, reset: () => void) {
    const snapshot = map.lenses.getState();
    const button = document.querySelector<HTMLButtonElement>('#reset-lens')!;
    const status = document.querySelector<HTMLOutputElement>('#lens-state')!;
    button.disabled = false;
    button.onclick = () => {
        reset();
        map.lenses.restore(snapshot);
        status.value = 'Initial lenses restored.';
    };
    map.events.on(MapEvent.LENS_CHANGE, ({ phase, lens }) => {
        if (phase !== 'end' || !lens) return;
        const shape = lens.shape;
        if (shape.type === 'circle') status.value = 'Radius ' + Math.round(shape.radius) + ' m';
        else if (shape.type === 'polygon') status.value = 'Study area updated.';
        else {
            const [a, b, c, d] = shape.bounds;
            const name = lens.id === 'area' || lens.id === 'block' ? 'Frame' : lens.id;
            status.value = name + ' center · ' + Math.round((a + c) / 2) + ', ' + Math.round((b + d) / 2) + ' (' + map.workspaceCrs + ')';
        }
    });
    onExampleDispose(() => { button.onclick = null; });
    map.draw();
}
