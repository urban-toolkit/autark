import { loadingOverlay } from '@urban-toolkit/autk-ui/dom';
import { ShadowsApp } from './src/app';
import { initUi, type ShadowsUiHandle } from './src/ui';

async function main(): Promise<void> {
    const loading = loadingOverlay({ title: 'Preparing Manhattan', fullViewport: true });
    document.getElementById('loading-overlay')!.replaceWith(loading.element);
    const app = new ShadowsApp();
    let ui: ShadowsUiHandle | undefined;
    window.addEventListener('pagehide', () => {
        ui?.dispose();
        app.disposeAnalysis();
        loading.dispose();
    }, { once: true });
    try {
        const canvas = document.querySelector('canvas');
        if (!canvas) throw new Error('Canvas not found.');
        await app.init({ canvas, legendContainer: document.getElementById('legendSlot')!, onProgress: loading.setState });
        ui = initUi(app);
        loading.setState('Computing initial shadows…');
        await ui.runInitialShadow((text) => loading.setState('Computing initial shadows…', text));
        loading.hide();
    } catch (error) {
        console.error(error);
        loading.showError('Failed to load the Shadows case study.', 'Check WebGPU support and the local Manhattan data path.');
    }
}

void main();
