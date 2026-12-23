import { keyValue, stat, type KpiTile } from '../components/information';
import { grid, stack, type LayoutChild } from '../layout/composition';

export interface ResultSummaryOptions extends KpiTile {
  /** Optional normalized share, also conveyed by the formatted value. */
  fraction?: number;
  supporting?: Parameters<typeof keyValue>[0];
  details?: LayoutChild;
}

/** Emphasize one formatted measurement. Explanations and additional controls are optional. */
export function resultSummary(options: ResultSummaryOptions) {
  const headline = stat(options);
  const parts: LayoutChild[] = [headline];
  if (options.fraction !== undefined) {
    const fraction = options.fraction;
    if (!Number.isFinite(fraction) || fraction < 0 || fraction > 1)
      throw new RangeError('Expected a fraction in [0, 1]');
    const track = document.createElement('div');
    track.className = 'autk-result-track';
    track.setAttribute('aria-hidden', 'true');
    const fill = document.createElement('div');
    fill.style.width = fraction * 100 + '%';
    track.append(fill);
    parts.push(track);
  }
  if (options.supporting?.length) parts.push(keyValue(options.supporting));
  if (options.details) parts.push(options.details);
  const { element } = stack(parts);
  element.classList.add('autk-result');
  return { element, label: headline.label, value: headline.value };
}

/** The caller defines the reference, comparison, units and meaning of the difference. */
export function resultComparison(options: { baseline: KpiTile; proposed: KpiTile; change: KpiTile }) {
  const baseline = stat(options.baseline);
  const proposed = stat(options.proposed);
  const change = stat(options.change);
  const pair = grid({ columns: 2, children: [baseline, proposed] });
  const { element } = stack([pair, change]);
  element.classList.add('autk-comparison');
  return { element, baseline, proposed, change };
}
