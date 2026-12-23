import '@urban-toolkit/autk-ui/styles.css';
import { button, popover } from '@urban-toolkit/autk-ui/dom';

export default function enhance() {
  // Example focus
  const help = button({ label: 'Tour help', onClick: () => guide.toggle() });
  const guide = popover({
    title: 'Explore after the tour', anchor: help.element, placement: 'top-end', topLayer: true,
  });
  // End focus
  guide.body.textContent = 'Drag to pan, Shift-drag to tilt, and scroll to zoom. Choose Replay tour to start again at Battery Park.';
  document.querySelector('#map-help')!.append(help.element, guide.element);
  return () => {
    guide.dispose();
    help.dispose();
    help.element.remove();
  };
}
