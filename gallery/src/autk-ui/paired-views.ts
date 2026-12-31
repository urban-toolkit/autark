import { split, stack } from '@urban-toolkit/autk-ui/dom';
import { onExampleDispose } from '../example';

/** Keep the original analysis hosts when the map and the other views stack. */
export function pairedViews(ratio: [number, number] = [1, 1]) {
    const host = document.getElementById('study')!;
    const [map, ...views] = Array.from(host.children) as HTMLElement[];
    const details = views.length === 1 ? views[0] : stack(views);
    const layout = split({ children: [map, details], ratio, collapseBelow: 800 });
    host.append(layout.element);
    onExampleDispose(layout.dispose);
}
