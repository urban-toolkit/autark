import {
  ColorMap,
  ColorMapDomainStrategy,
  ColorMapInterpolator,
  type ColorMapConfig,
  type ColorHEX,
} from '@urban-toolkit/autk-core';
import { hsl, lab, quantile } from 'd3';

export const missingColor = '#c0c5ce';

// Violet and magenta identify lineages. Geometry uses greens, olives, and gold for parents.
const lineagePalette: ColorHEX[] = [
  '#7570b3',
  '#a62675',
  '#522780',
  '#e097c4',
  '#9a81d3',
  '#74164e',
  '#be53a0',
  '#c4b5e4',
];
const parentPalette: ColorHEX[] = [
  '#677a35',
  '#d9c866',
  '#4b895b',
  '#c4d497',
  '#827747',
  '#88b580',
  '#aabc42',
  '#3b6349',
];

export function lineageColors(lineages: ReadonlyMap<string, string>): Map<string, ColorHEX> {
  const groups = [...new Set(lineages.values())].sort();
  return new Map(groups.map((id, index) => [id, lineagePalette[index % lineagePalette.length]]));
}

/** Assigns separate colors to the parents in a single Geometry panel. */
export function geometryParentColors(parentIds: Iterable<string>): Map<string, ColorHEX> {
  const ids = [...new Set(parentIds)].sort();
  const colors = [...parentPalette];
  if (ids.length > colors.length) {
    const candidates = new Set<ColorHEX>();
    for (let hue = 48; hue <= 155; hue += 2) {
      for (const saturation of [0.45, 0.65, 0.85]) {
        for (const lightness of [0.32, 0.42, 0.52, 0.62, 0.72, 0.82]) {
          candidates.add(hsl(hue, saturation, lightness).formatHex() as ColorHEX);
        }
      }
    }
    for (const color of colors) candidates.delete(color);
    const distance = (a: ReturnType<typeof lab>, b: ReturnType<typeof lab>) =>
      (a.l - b.l) ** 2 + (a.a - b.a) ** 2 + (a.b - b.b) ** 2;
    const reserved = [...colors, missingColor].map((color) => lab(color));
    const choices = [...candidates].map((color) => {
      const sample = lab(color);
      return { color, sample, gap: Math.min(...reserved.map((other) => distance(sample, other))) };
    });
    while (colors.length < ids.length && choices.length) {
      const best = choices.reduce((a, b) => (b.gap > a.gap ? b : a));
      colors.push(best.color);
      for (const choice of choices) choice.gap = Math.min(choice.gap, distance(choice.sample, best.sample));
      choices.splice(choices.indexOf(best), 1);
    }
  }
  return new Map(ids.map((id, index) => [id, colors[index % colors.length]]));
}

function palette(interpolator: ColorMapInterpolator) {
  const stops = ColorMap.getColorArray(interpolator, 33).map(ColorMap.rgbToHex);
  return { interpolator, gradient: `linear-gradient(90deg in srgb, ${stops.join(', ')})` };
}

const changes = palette(ColorMapInterpolator.DIV_RED_BLUE);
const values = palette(ColorMapInterpolator.SEQ_GREENS);

function valueDomain(observations: number[]): [number, number] {
  const low = quantile(observations, 0.02) ?? 0;
  const high = quantile(observations, 0.98) ?? 0;
  if (low < high) return [low, high];
  // A mass of zeros can hide rare nonzero values in floor area and building counts.
  return [
    0,
    high ||
      quantile(
        observations.filter((value) => value > 0),
        0.98,
      ) ||
      1,
  ];
}

function changeDomain(observations: number[]): [number, number, number] {
  // Zero is the neutral color for changes. Ignore unchanged values when choosing the spread.
  const limit = quantile(observations.filter((value) => value !== 0).map(Math.abs), 0.98) ?? 1;
  return [-limit, 0, limit];
}

export function historyColorScale(levels: boolean, observations: number[]) {
  const { interpolator, gradient } = levels ? values : changes;
  const domain = levels ? valueDomain(observations) : changeDomain(observations);
  const config: ColorMapConfig = {
    interpolator,
    domainSpec: { type: ColorMapDomainStrategy.USER, params: domain },
  };
  const sample = ColorMap.getColorFunction(interpolator, domain);
  const lower = domain[0];
  const upper = domain[domain.length - 1];
  return {
    levels,
    domain,
    config,
    gradient,
    color(value: number | null) {
      if (value === null || !Number.isFinite(value)) return missingColor;
      const { r, g, b } = sample(Math.max(lower, Math.min(upper, value)));
      return `rgb(${r}, ${g}, ${b})`;
    },
  };
}

export type HistoryColorScale = ReturnType<typeof historyColorScale>;
