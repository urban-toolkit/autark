import { ShadowsApp } from './src/app';
import { initUi } from './src/ui';
import { hideLoading, setLoadingState, showError } from '../shared/ui';

async function main(): Promise<void> {
    try {
        const canvas = document.querySelector('canvas');
        if (!canvas) throw new Error('Canvas not found.');
        const app = new ShadowsApp();
        window.addEventListener('pagehide', () => app.disposeAnalysis());
        await app.init({ canvas, onProgress: setLoadingState });
        const ui = initUi(app);
        setLoadingState('Computing initial shadows…', 'Summer solstice · 4 hours');
        await ui.runInitialShadow((text) => setLoadingState('Computing initial shadows…', text));
        hideLoading();
    } catch (error) {
        console.error(error);
        showError('Failed to load the Shadows case study.', 'Check WebGPU support and the local Manhattan data path.');
    }
}

void main();
