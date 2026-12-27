import { loadingOverlay } from '@urban-toolkit/autk-ui/dom';

/** Keep the failed operation visible even when the browser console is unavailable. */
export function startupOverlay(total: number) {
  const loading = loadingOverlay({ title: 'Preparing Manhattan', fullViewport: true });
  let step = 'Starting…';
  let started = 0;
  return {
    element: loading.element,
    hide: loading.hide,
    onProgress(message: string) {
      step = message;
      loading.setState(message, `Step ${++started} of ${total}`);
    },
    showError(error: unknown) {
      const detail = error instanceof Error ? error.message : String(error);
      loading.showError('Failed to load the Urbane case study.', `${step} ${detail}`);
    },
  };
}
