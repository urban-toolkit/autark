import { UrbaneApp } from './src/app';
import { initUi } from './src/ui';
import { loadingOverlay } from '@urban-toolkit/autk-ui/dom';

async function main(): Promise<void> {
  const loading = loadingOverlay({ title: 'Preparing Manhattan', fullViewport: true });
  document.getElementById('loading-overlay')!.replaceWith(loading.element);
  const app = new UrbaneApp();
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
      onProgress: loading.setState,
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
    loading.showError('Failed to load the Urbane case study.', 'Please verify the dataset paths and reload the page.');
  }
}

void main();
