import type { TransferFunction } from '@urban-toolkit/autk-core';

export type PulseResolution = 'hour' | 'dayOfWeek' | 'month';

export const RESOLUTION_ORDER: readonly PulseResolution[] = ['hour', 'dayOfWeek', 'month'];

export const RESOLUTION_BIN_COUNT: Record<PulseResolution, number> = {
    hour: 24,
    dayOfWeek: 7,
    month: 12,
};

export const RESOLUTION_LABELS: Record<PulseResolution, string> = {
    hour: 'Hour of day',
    dayOfWeek: 'Day of week',
    month: 'Month of year',
};

export const HOUR_LABELS: readonly string[] = Array.from(
    { length: 24 },
    (_, hour) => `${String(hour).padStart(2, '0')}:00`,
);

/** Monday-first legacy bin ordering. */
export const DAY_OF_WEEK_LABELS: readonly string[] = [
    'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun',
];

/** January-first legacy bin ordering. */
export const MONTH_LABELS: readonly string[] = [
    'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
];

export function getBinLabels(resolution: PulseResolution): readonly string[] {
    switch (resolution) {
        case 'hour':
            return HOUR_LABELS;
        case 'dayOfWeek':
            return DAY_OF_WEEK_LABELS;
        case 'month':
            return MONTH_LABELS;
    }
}

export function formatBinLabel(resolution: PulseResolution, bin: number): string {
    const labels = getBinLabels(resolution);
    return labels[bin] ?? `Bin ${bin}`;
}

export const DEFAULT_RESOLUTION: PulseResolution = 'hour';
export const DEFAULT_BIN_BY_RESOLUTION: Readonly<Record<PulseResolution, number>> = {
    hour: 11, // The Beats header numbers the hours 1–24.
    dayOfWeek: 3,
    month: 5,
};

/** Shared sequential palette for the Event Density overlay across both maps. */
export const HEATMAP_PALETTE = [
    '#fbf1da',
    '#e8c98d',
    '#cb9463',
    '#a5614f',
    '#6d3545',
] as const;

/** Zero values stay transparent over imagery; higher counts become progressively opaque. */
export const HEATMAP_TRANSFER_FUNCTION: TransferFunction = {
    mode: 'far-zero',
    zeroCenter: 0,
    opacityMin: 0,
    opacityMax: 0.68,
    gamma: 0.85,
};

export const DATASET_ACCENT_HEX = {
    nyc: '#c93b2b',
    sf: '#1b8a5a',
} as const;

export const DATASET_ACCENT_RGB: Record<string, { r: number; g: number; b: number; alpha: number }> = {
    nyc: { r: 201, g: 59, b: 43, alpha: 1 },
    sf: { r: 27, g: 138, b: 90, alpha: 1 },
};

export const DEFAULT_ACCENT_RGB = { r: 201, g: 59, b: 43, alpha: 1 };

export const DATASET_DIRECTORY = 'data/urban-pulse';
export const MANIFEST_RELATIVE_PATH = `${DATASET_DIRECTORY}/manifest.json`;
