import { floatingLayout, panel } from '@urban-toolkit/autk-ui/dom';
import { onExampleDispose } from '../example';

export function mapLayout(avoidOverlap = false) {
    const canvas = document.querySelector('canvas')!;
    const host = canvas.parentElement!;
    const layout = floatingLayout({ stage: canvas, avoidOverlap });
    host.append(layout.element);
    onExampleDispose(layout.dispose);
    return layout;
}

export function satelliteLayout() {
    const layout = mapLayout(true);
    layout.setBottomRightOffset(28);
    const key = panel({ floating: true, fitContent: true, flush: true });
    key.body.append(document.getElementById('legend')!);
    layout.slots.bottomRight.append(key.element);
    onExampleDispose(key.dispose);
    return layout;
}
