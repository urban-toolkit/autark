import '@urban-toolkit/autk-ui/styles.css';
import { loadingOverlay } from '@urban-toolkit/autk-ui/dom';

export async function duringLoad(load: () => Promise<unknown>, retry: () => void, onDispose: (cleanup: () => void) => void) {
  const stage = document.querySelector('.map-stage')!;
  // Example focus
  const progress = loadingOverlay({ title: 'Loading GeoJSON' });
  stage.append(progress.element);
  progress.setState('Fetching the selected geometry…');
  // End focus
  onDispose(() => progress.dispose());
  try {
    await load();
    progress.hide();
  } catch (error) {
    progress.showError('Could not load this layer.', 'Check your connection and try again.');
    const button = document.createElement('button');
    button.textContent = 'Retry';
    button.onclick = retry;
    document.querySelector('.variant-controls')!.append(button);
    onDispose(() => button.remove());
    throw error;
  }
}
