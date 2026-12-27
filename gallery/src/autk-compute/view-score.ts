export const floors = 10;
export const weights = { water: 0.2, parks: 0.35, sky: 0.45 } as const;
export const clip = { near: 0.1, far: 20000 };
export const tileSize = 32;

export function windowRenderCode(mode: 'focus' | 'runnable'): string {
    const options = mode === 'focus' ? '' : `
  tileSize: ${tileSize}, camera: { clip: { near: ${clip.near}, far: ${clip.far} } },`;
    return `const result = await new ComputeRender().run({
  layers: scene,${options}
  viewpoints: { collection: building, strategy: { type: 'building-windows', floors: ${floors} } },
  aggregation: { type: 'classes', includeBackground: true, backgroundLayerType: 'sky' },
});`;
}
