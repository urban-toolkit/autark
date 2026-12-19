import { afterEach, expect, it } from 'vitest';
import { initUi } from '../../src/urbane/src/ui';
import type { UrbaneApp } from '../../src/urbane/src/app';

const originalUrl = location.href;
afterEach(() => {
  history.replaceState(null, '', originalUrl);
  document.body.replaceChildren();
});

it('restores the initial thematic field', async () => {
  const html = await (await fetch('/usecases/src/urbane/main.html')).text();
  document.body.innerHTML = new DOMParser().parseFromString(html, 'text/html').body.innerHTML;
  document.querySelector<HTMLElement>('#loading-overlay')!.hidden = true;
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
    setBasemap: () => {},
    updateThematic(column: string) {
      this.thematicColumn = column;
      this.onChange();
    },
  };

  history.replaceState(null, '', '#thematic=sjoin.avg.skyExposure');

  initUi(app as unknown as UrbaneApp);
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect([app.thematicColumn, location.hash]).toEqual(['sjoin.avg.skyExposure', '#thematic=sjoin.avg.skyExposure']);
});
