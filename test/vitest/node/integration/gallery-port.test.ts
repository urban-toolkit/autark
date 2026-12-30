import { afterEach, expect, it, vi } from 'vitest';

afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
});

it.each([[undefined, 4180], ['14180', 14180]] as const)('uses the same Gallery port for Vite and Playwright (%s)', async (value, port) => {
    vi.stubEnv('AUTK_GALLERY_PORT', value);
    vi.stubEnv('AUTK_E2E_PROJECT', 'gallery');
    const { default: config } = await import('../../../playwright.config');
    const url = `http://127.0.0.1:${port}`;
    expect(config.projects?.find(project => project.name === 'gallery')?.use?.baseURL).toBe(url);
    expect(config.webServer).toEqual([expect.objectContaining({
        url: url + '/gallery/index.html',
        command: expect.stringContaining(`--port ${port} --strictPort`),
    })]);
});

it('rejects an invalid port before launching Vite', async () => {
    vi.stubEnv('AUTK_GALLERY_PORT', '0');
    await expect(import('../../../playwright.config')).rejects.toThrow('Invalid AUTK_GALLERY_PORT');
});
