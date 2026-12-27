import { UrbaneApp } from './src/app';
import { initUi } from './src/ui';
import { startupOverlay } from './src/ui/startup';

async function main(): Promise<void> {
  const app = new UrbaneApp();
  const loading = startupOverlay(app.loadSteps);
  document.getElementById('loading-overlay')!.replaceWith(loading.element);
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
      onProgress: loading.onProgress,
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
    loading.showError(error);
  }
}

void main();
