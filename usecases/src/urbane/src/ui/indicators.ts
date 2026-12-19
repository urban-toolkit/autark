import { scoreDirections, SCORE_FIELD, indicatorFields } from '../config';
import type { UrbaneApp } from '../app';
import { query, type RunAction, type View } from './workspace';

/** Build the color menu, chart axes and score inputs from the same list of indicators. */
export function setupIndicators(app: UrbaneApp, view: View, act: RunAction) {
  const thematic = query<HTMLSelectElement>('thematicSelect');
  const scoreStatus = query('scoreStatus');
  const status = query('operationStatus');
  const host = query('weightsSliders');
  const title = (label: string) => label.replace(/_/g, ' ').replace(/\b\p{L}/gu, (letter) => letter.toUpperCase());

  thematic.addEventListener('change', () => {
    view.set('thematic', thematic.value, { history: 'push', source: 'ui' });
    void act(() => app.updateThematic(thematic.value));
  });

  let sliders: HTMLInputElement[] = [];
  let axes: HTMLInputElement[] = [];
  let directions: HTMLInputElement[] = [];
  let indicatorSignature = '';
  let scoreTimer: ReturnType<typeof setTimeout> | undefined;

  /** Applies the current weights after a short pause, so a drag or rapid clicks run once. */
  function applyScore(onError?: () => void): void {
    clearTimeout(scoreTimer);
    const run = () => {
      if (app.scenario) return;
      scoreStatus.textContent = '';
      void act(async () => {
        try {
          await app.updateWeights(
            sliders.map((slider) => (app.activeDimensions.includes(slider.dataset.field!) ? Number(slider.value) : 0)),
            thematic.value,
            directions.map((input) => input.checked),
          );
          scoreStatus.textContent = '';
        } catch (error) {
          scoreStatus.textContent = '';
          onError?.();
          throw error;
        }
      }, true);
    };
    scoreTimer = setTimeout(run, 250);
  }

  // The parallel chart requires at least two visible axes.
  function axisCheckbox(value: string, label: string) {
    const input = document.createElement('input');
    Object.assign(input, { type: 'checkbox', value, checked: app.activeDimensions.includes(value) });
    input.addEventListener('change', () => {
      const selected = axes.filter((axis) => axis.checked).map((axis) => axis.value);
      if (selected.length < 2) {
        input.checked = true;
        status.textContent = 'Keep at least two active indicators.';
        status.hidden = false;
      } else void act(() => app.setDimensions(selected), true);
    });

    const caption = document.createElement('span');
    const toggle = document.createElement('label');
    toggle.append(input, label);
    caption.append(toggle);
    axes.push(input);
    return caption;
  }

  function addWeightRow(field: string, name: string, value: number, inverted: boolean) {
    const row = document.createElement('div');
    row.className = 'weight-row';
    row.dataset.field = field;
    const caption = axisCheckbox(field, name);
    const slider = document.createElement('input');
    Object.assign(slider, { type: 'range', min: '0', max: '1', step: '0.001', value: String(value) });
    slider.setAttribute('aria-label', name);
    slider.dataset.field = field;

    const amount = document.createElement('span');
    amount.className = 'weight-amount';
    amount.textContent = value.toFixed(3);
    slider.addEventListener('input', () => {
      // Only active indicators draw from the shared budget of 1.
      const otherWeights = sliders
        .filter((item) => item !== slider && app.activeDimensions.includes(item.dataset.field!))
        .reduce((sum, item) => sum + Number(item.value), 0);
      const remaining = Math.max(0, 1 - otherWeights);
      slider.value = String(Math.min(Number(slider.value), Number(remaining.toFixed(3))));
      amount.textContent = Number(slider.value).toFixed(3);
      scoreStatus.textContent = '';
      applyScore();
    });
    const directionLabel = document.createElement('label');
    directionLabel.className = 'invert-toggle';
    directionLabel.title = 'Invert score direction: lower values are better';
    const direction = document.createElement('input');
    direction.type = 'checkbox';
    direction.checked = inverted;
    direction.dataset.direction = field;
    direction.setAttribute('aria-label', `${name}: lower is better`);
    direction.addEventListener('change', () => {
      const checked = direction.checked;
      scoreStatus.textContent = '';
      applyScore(() => {
        direction.checked = !checked;
      });
    });
    directionLabel.append(direction, 'Invert');

    row.append(caption, slider, amount, directionLabel);
    host.append(row);
    directions.push(direction);
    sliders.push(slider);
  }

  function refreshIndicators(): void {
    // Preserve the current controls while a user is dragging a slider.
    const scope = app.uploadedIndicators.map((indicator) => indicator.id).join(',');
    const signature = `${scope}:${app.activeDimensions.join(',')}`;
    if (signature === indicatorSignature) return;
    indicatorSignature = signature;

    // Match the GPU input order. Score itself is an output with no weight.
    const uploads = app.uploadedIndicators;
    const weights = [...app.weights, app.skyExposureWeight, ...uploads.map((input) => input.weight)];
    const inverted = scoreDirections(app.datasets, app);
    const inputs = indicatorFields(app.datasets, uploads).map(({ field, label }, index) => ({
      field,
      name: title(label),
      weight: weights[index],
      inverted: inverted[index],
    }));
    const fields = [{ field: SCORE_FIELD, name: 'Score' }, ...inputs];
    const options = fields
      .filter(({ field }) => app.activeDimensions.includes(field))
      .map(({ field, name }) => new Option(name, field));
    thematic.replaceChildren(new Option('None', 'none'), ...options);

    host.replaceChildren();
    axes = [];
    sliders = [];
    directions = [];
    const output = document.createElement('div');
    output.className = 'weight-row';
    const note = document.createElement('span');
    note.className = 'chart-note';
    note.textContent = 'Computed';
    output.append(axisCheckbox(SCORE_FIELD, 'Score'), note);
    host.append(output);
    for (const { field, name, weight, inverted } of inputs) addWeightRow(field, name, weight, inverted);
  }

  function refresh(busy: boolean) {
    refreshIndicators();
    thematic.value = app.thematicColumn;
    if (view.value.thematic !== app.thematicColumn) {
      view.set('thematic', app.thematicColumn, { history: 'replace', source: 'app' });
    }
    thematic.disabled = busy || !!app.scenario;
    for (const control of axes) control.disabled = busy;
    for (const direction of directions)
      direction.disabled = busy || !app.activeDimensions.includes(direction.dataset.direction!);
    for (const slider of sliders) slider.disabled = busy || !app.activeDimensions.includes(slider.dataset.field!);
    for (const axis of axes) axis.checked = app.activeDimensions.includes(axis.value);
  }
  return { thematic, refresh };
}
