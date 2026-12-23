import { afterEach, expect, it } from 'vitest';
import { initUi } from '../../../../src/urbane/src/ui';
import type { UrbaneApp } from '../../../../src/urbane/src/app';

const originalUrl = location.href;
afterEach(() => {
  history.replaceState(null, '', originalUrl);
  document.body.replaceChildren();
});

it('restores the thematic field and keeps neighborhood visibility independent of imagery', async () => {
  const html = await (await fetch('/usecases/src/urbane/main.html')).text();
  document.body.innerHTML = new DOMParser().parseFromString(html, 'text/html').body.innerHTML;
  document.querySelector<HTMLElement>('#loading-overlay')!.hidden = true;
  const imagery: boolean[] = [];
  const neighborhoods: (boolean | undefined)[] = [];
  const app = {
    datasets: [],
    weights: [],
    skyExposureWeight: 0,
    invertedFields: new Set(),
    uploadedIndicators: [],
    activeDimensions: ['compute.score', 'sjoin.avg.skyExposure'],
    thematicColumn: 'compute.score',
    currentLevel: 'neighborhoods',
    selectedNeighIds: [] as number[],
    selectedBuildingIds: [0],
    neighborhoodNames: [],
    scenario: undefined,
    onChange: () => {},
    setBasemap: (visible: boolean) => imagery.push(visible),
    setNeighborhoods: (visible?: boolean) => neighborhoods.push(visible),
    updateThematic(column: string) {
      this.thematicColumn = column;
      this.onChange();
    },
  };

  history.replaceState(null, '', '#thematic=sjoin.avg.skyExposure&neighborhoods=0');

  const dispose = initUi(app as unknown as UrbaneApp);
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(app.thematicColumn).toBe('sjoin.avg.skyExposure');
  const toggle = document.querySelector<HTMLInputElement>('#showNeighborhoods')!;
  expect(toggle.checked).toBe(false);
  expect(neighborhoods).toEqual([false]);
  toggle.click();
  await Promise.resolve();
  expect(new URLSearchParams(location.hash.slice(1)).get('neighborhoods')).toBe('1');
  expect(neighborhoods).toEqual([false, true]);
  expect(imagery).toEqual([true]);
  expect(new URLSearchParams(location.hash.slice(1)).get('thematic')).toBe('sjoin.avg.skyExposure');
  dispose();
});
