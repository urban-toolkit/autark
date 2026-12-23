import '@urban-toolkit/autk-ui/styles.css';
import { bindOverflow } from '@urban-toolkit/autk-ui/dom';

export default function enhance() {
  const toolbar = document.querySelector<HTMLElement>('.variant-controls')!;
  const target = toolbar.querySelector('[data-variant-parameter="variant"]')!.closest('label')!;
  const measure = toolbar.querySelector('[data-variant-parameter="measure"]')!.closest('label')!;

  // Example focus
  const restore = bindOverflow(toolbar, {
    label: 'More filters',
    items: [{ element: target, priority: 1 }, { element: measure }],
  });
  // End focus
  return () => restore();
}
