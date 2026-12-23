export function mapLegend(host: HTMLElement): HTMLElement {
    const legend = host.querySelector<HTMLElement>('[id^="autkMapLegend-"]');
    if (!legend) throw new Error('Expected a legend in this map container');
    return legend;
}
