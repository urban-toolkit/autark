import { bindPulseLayout } from './layout';
import { UrbanPulseApp } from './app';
import { initUi } from './ui';
import { loadingOverlay } from '@urban-toolkit/autk-ui/dom';

async function main(): Promise<void> {
    const loading = loadingOverlay({ title: 'Preparing Urban Pulse', fullViewport: true });
    document.getElementById('loading-overlay')!.replaceWith(loading.element);
    const canvas0 = document.querySelector<HTMLCanvasElement>('#mapCanvas0');
    const canvas1 = document.querySelector<HTMLCanvasElement>('#mapCanvas1');

    if (!canvas0 || !canvas1) {
        loading.showError('Failed to load Urban Pulse.', 'Map canvas elements are missing from the page.');
        return;
    }

    const layout = bindPulseLayout(document.getElementById('app')!);
    const app = new UrbanPulseApp();
    let disposeUi: (() => void) | undefined;

    window.addEventListener('pagehide', () => {
        loading.dispose();
        disposeUi?.();
        layout.dispose();
        void app.destroy();
    });

    try {
        await app.init({
            canvases: [canvas0, canvas1],
            legendContainer: document.getElementById('legendSlot')!,
            onProgress: loading.setState,
        });
        disposeUi = initUi(app, layout.inspector);
        loading.hide();
    } catch (error) {
        console.error(error);
        const detail = error instanceof Error
            ? error.message
            : 'Please verify the Urban Pulse dataset files and reload the page.';
        loading.showError('Failed to load the Urban Pulse case study.', detail);
    }
}

void main();
