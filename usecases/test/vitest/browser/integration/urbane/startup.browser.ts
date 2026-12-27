import { expect, it } from 'vitest';
import { startupOverlay } from '../../../../../src/urbane/src/ui/startup';

it('shows the failing step and cause, then starts a new load from step one', () => {
    const first = startupOverlay(23);
    const report = first.onProgress;
    report('Initializing spatial database…');
    report('Downloading the Manhattan map…');
    expect(first.element.textContent).toContain('Step 2 of 23');
    first.showError(new Error('Failed to fetch PBF file: 503 Service Unavailable'));
    expect(first.element.hidden).toBe(false);
    expect(first.element.textContent).toContain('Downloading the Manhattan map… Failed to fetch PBF file: 503');
    const retry = startupOverlay(23);
    retry.onProgress('Initializing spatial database…');
    expect(retry.element.textContent).toContain('Step 1 of 23');
    expect(retry.element.textContent).not.toContain('503');
    retry.hide();
    expect(retry.element.hidden).toBe(true);
});
