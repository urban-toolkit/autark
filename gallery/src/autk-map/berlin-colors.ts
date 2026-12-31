import type { ColorMapInterpolator } from '@urban-toolkit/autk-core';

/** Berlin boroughs in the official 01–12 order used by the categorical legend. */
const BERLIN_BEZIRKE = [
    'Mitte',
    'Friedrichshain-Kreuzberg',
    'Pankow',
    'Charlottenburg-Wilmersdorf',
    'Spandau',
    'Steglitz-Zehlendorf',
    'Tempelhof-Schöneberg',
    'Neukölln',
    'Treptow-Köpenick',
    'Marzahn-Hellersdorf',
    'Lichtenberg',
    'Reinickendorf',
];

export const SIZE_CLASSES = ['1', '2', '3', '4', '5', '6', '7', '8'];

interface Coloring {
    title: string;
    property: 'bezirk' | 'size_class' | 'area_km2';
    interpolator: keyof typeof ColorMapInterpolator;
    domain?: string[];
}

// The map and both code panels use the same property, palette and category order.
const colorings: Record<string, Coloring> = {
    category: {
        title: 'Berlin boroughs (Bezirk)', property: 'bezirk',
        interpolator: 'CAT_PAIRED', domain: BERLIN_BEZIRKE,
    },
    'category-short': {
        title: 'Area classes (quantiles 1–8)', property: 'size_class',
        interpolator: 'CAT_PAIRED', domain: SIZE_CLASSES,
    },
    sequential: {
        title: 'Berlin quarter surface area (km²)', property: 'area_km2', interpolator: 'SEQ_BLUES',
    },
    diverging: {
        title: 'Quarter area relative to city distribution (km²)', property: 'area_km2', interpolator: 'DIV_RED_BLUE',
    },
};

export function berlinColoring(variant = 'category'): Coloring {
    return Object.prototype.hasOwnProperty.call(colorings, variant) ? colorings[variant] : colorings.category;
}
