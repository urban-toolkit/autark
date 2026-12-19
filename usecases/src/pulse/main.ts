import { UrbanPulseApp } from './app';
import { initUi } from './ui';
import { hideLoading, setLoadingState, showError } from '../shared/ui';

async function main(): Promise<void> {
    const canvas0 = document.querySelector<HTMLCanvasElement>('#mapCanvas0');
    const canvas1 = document.querySelector<HTMLCanvasElement>('#mapCanvas1');

    if (!canvas0 || !canvas1) {
        showError('Failed to load Urban Pulse.', 'Map canvas elements are missing from the page.');
        return;
    }

    const app = new UrbanPulseApp();
    let disposeUi: (() => void) | undefined;

    window.addEventListener('pagehide', () => {
        disposeUi?.();
        void app.destroy();
    });

    try {
        await app.init({
            canvases: [canvas0, canvas1],
            onProgress: setLoadingState,
        });
        disposeUi = initUi(app);
        hideLoading();
    } catch (error) {
        console.error(error);
        const detail = error instanceof Error
            ? error.message
            : 'Please verify the Urban Pulse dataset files and reload the page.';
        showError('Failed to load the Urban Pulse case study.', detail);
    }
}

void main();
