import type { UrbaneApp } from '../app';
import { query, type RunAction } from './workspace';
import {
  parseIndicatorCsv,
  prepareCsvPoints,
  type CsvAggregation,
  type CsvJoinReport,
  type CsvTable,
} from '../data';

function formatCoverage({ matchedFeatures, totalFeatures }: CsvJoinReport['neighborhoods']): string {
  return `${matchedFeatures.toLocaleString()}/${totalFeatures.toLocaleString()}`;
}

/** Preview and validate locally before asking the app to join observations at both levels. */
export function setupCsv(app: UrbaneApp, act: RunAction, refresh: () => void) {
  const csvFile = query<HTMLInputElement>('csvFile');
  const csvAggregation = query<HTMLSelectElement>('csvAggregation');
  const csvValue = query<HTMLSelectElement>('csvValue');
  const csvLabel = query<HTMLInputElement>('csvLabel');
  const csvPreview = query<HTMLButtonElement>('csvPreview');
  const csvApply = query<HTMLButtonElement>('csvApply');
  const csvReport = query('csvReport');
  let csvTable: CsvTable | undefined;
  let csvChecked = false;

  csvFile.addEventListener(
    'change',
    () =>
      void act(async () => {
        csvTable = undefined;
        csvChecked = false;
        csvPreview.disabled = true;
        const file = csvFile.files?.[0];
        if (!file) return;
        if (file.size > 10 * 1024 * 1024) throw new Error('CSV files must be at most 10 MB.');
        const parsed = parseIndicatorCsv(await file.text());
        csvTable = parsed;
        csvValue.replaceChildren(
          ...parsed.headers
            .filter((header) => !['latitude', 'longitude', 'key'].includes(header.toLowerCase()))
            .map((header) => new Option(header, header)),
        );
        csvAggregation.value = 'count';
        csvLabel.value = file.name.replace(/\.csv$/i, '');
        csvReport.textContent = `${parsed.rows.length.toLocaleString()} observations loaded. Latitude/longitude are used automatically at both levels.`;
        csvPreview.disabled = false;
      }, true),
  );
  for (const control of [csvAggregation, csvValue, csvLabel])
    control.addEventListener('change', () => {
      csvChecked = false;
      csvApply.disabled = true;
      if (control === csvValue && csvAggregation.value !== 'count') csvLabel.value = csvValue.value;
      refresh();
    });

  csvPreview.addEventListener(
    'click',
    () =>
      void act(() => {
        csvChecked = false;
        if (!csvTable) throw new Error('Choose a CSV file first.');
        const prepared = prepareCsvPoints(csvTable, csvAggregation.value as CsvAggregation, csvValue.value);
        if (!csvLabel.value.trim()) throw new Error('Provide an indicator label.');
        const points = prepared.rows.length.toLocaleString();
        const missing = prepared.missingValues.toLocaleString();
        csvReport.textContent = `${points} valid point observations · ${missing} blank numeric values. Ready to join at both levels.`;
        csvChecked = true;
      }),
  );

  csvApply.addEventListener(
    'click',
    () =>
      void act(async () => {
        if (!csvTable || !csvChecked) throw new Error('Check data before adding the indicator.');
        csvReport.textContent = 'Joining points to neighborhoods and buildings…';
        const report = await app.importCsv(
          csvTable,
          csvAggregation.value as CsvAggregation,
          csvValue.value,
          csvLabel.value,
        );
        csvReport.textContent = [
          `Added ${csvLabel.value} at both levels:`,
          `${formatCoverage(report.neighborhoods)} neighborhoods and`,
          `${formatCoverage(report.buildings)} buildings have nearby observations.`,
          'Weight starts at 0.',
        ].join(' ');
        csvChecked = false;
      }, true),
  );

  let previousScope = '';
  function refreshCsv(busy: boolean) {
    const scope = app.uploadedIndicators.map((indicator) => indicator.id).join(',') || 'base';
    if (scope !== previousScope) {
      previousScope = scope;
      csvChecked = false;
      csvReport.textContent = '';
    }
    const scenario = app.scenario;
    for (const control of [csvFile, csvAggregation, csvValue, csvLabel]) control.disabled = busy || !!scenario;
    csvValue.disabled = busy || !!scenario || csvAggregation.value === 'count';
    csvPreview.disabled = busy || !!scenario || !csvTable;
    csvApply.disabled = busy || !!scenario || !csvChecked;
  }
  return refreshCsv;
}
