// Each line contributes its own intrinsic width in the control's actual font.
// Keep sizing text out of the accessible name and the displayed value.
export function reserveOptions(select: HTMLSelectElement) {
  const labels = Array.from(select.options, option => option.hidden ? '' : option.label).join('\n');
  if (select.dataset.autkLabels !== labels) select.dataset.autkLabels = labels;
}

export function reserveReadout(
  input: HTMLInputElement,
  readout: HTMLElement,
  format: (value: number) => string = String,
  interval = false,
) {
  const values = new Set([Number(input.min), Number(input.max)]);
  if (input.step !== 'any' && Number(input.step) > 0 && Number(input.step) < 1) {
    // Use the browser's step rounding. Integer endpoints can hide decimal places.
    const sample = input.cloneNode() as HTMLInputElement;
    sample.value = input.min;
    sample.stepUp();
    values.add(sample.valueAsNumber);
    sample.value = input.max;
    sample.stepDown();
    values.add(sample.valueAsNumber);
  }
  readout.dataset.autkLabels = Array.from(values, value => {
    const label = format(value);
    return interval ? label + ' – ' + label : label;
  }).join('\n');
}
