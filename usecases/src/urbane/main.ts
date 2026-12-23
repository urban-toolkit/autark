import { UrbaneApp } from './src/app';
import { initUi } from './src/ui';
import { loadingOverlay } from '@urban-toolkit/autk-ui/dom';

async function main(): Promise<void> {
  const loading = loadingOverlay({ title: 'Preparing Manhattan', fullViewport: true });
  document.getElementById('loading-overlay')!.replaceWith(loading.element);
  const app = new UrbaneApp();
  let step = 'Starting…';
  let started = 0;
  try {
    const canvas = document.querySelector('canvas');
    const plotTable = document.querySelector('#plotBodyTable') as HTMLElement;
    const plotPcoords = document.querySelector('#plotBodyParallel') as HTMLElement;

    if (!canvas || !plotPcoords || !plotTable) {
      throw new Error('Canvas or plot body element not found.');
    }

    await app.init({
      canvas,
      legendContainer: document.getElementById('legendSlot')!,
      plotDivParallel: plotPcoords,
      plotDivTable: plotTable,
      onProgress: (message) => {
        step = message;
        // Steps differ in length, so show a count and leave out any time estimate.
        loading.setState(message, `Step ${++started} of ${app.loadSteps}`);
      },
    });

    const disposeUi = initUi(app);
    window.addEventListener('pagehide', (event) => {
      if (!event.persisted) {
        disposeUi();
        app.destroy();
      }
    });
    loading.hide();
  } catch (error) {
    app.destroy();
    console.error(error);
    // Phones and tablets have no visible console, so name the failed step and its cause on the page.
    const detail = error instanceof Error ? error.message : String(error);
    loading.showError('Failed to load the Urbane case study.', `${step} ${detail}`);
  }
}

void main();
