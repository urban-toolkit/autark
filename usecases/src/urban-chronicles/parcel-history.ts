import type { Lot, LotShapes } from './data';

type Shape = LotShapes['features'][number];
export type Footprint = { key: string; lot: string; year: number; shape: Shape };
export type ParcelLink = { from: string; to: string; overlap: number };
export type Period = { start: number; end: number; lots: (Footprint & { parent: string | null })[] };

export function parentLots(links: readonly ParcelLink[]) {
  const strongest = new Map<string, ParcelLink>();
  for (const link of links) {
    const previous = strongest.get(link.to);
    if (
      !previous ||
      link.overlap > previous.overlap ||
      (link.overlap === previous.overlap && link.from < previous.from)
    ) {
      strongest.set(link.to, link);
    }
  }
  const childCounts = new Map<string, number>();
  for (const { from } of strongest.values()) childCounts.set(from, (childCounts.get(from) ?? 0) + 1);
  const parents = new Map<string, string>();
  for (const key of [...strongest.keys()].sort()) {
    const { from } = strongest.get(key)!;
    const [, parent] = from.split('/');
    const [, child] = key.split('/');
    // Keep the parent ID through later releases until the parcel branches again.
    const continued = parent === child && childCounts.get(from) === 1;
    parents.set(key, (continued ? parents.get(from) : undefined) ?? parent);
  }
  return parents;
}

export function lotAgeAt(history: readonly { year: number }[], year: number): number | null {
  if (!history.some((observation) => observation.year === year)) return null;
  const firstYear = history.reduce((first, observation) => Math.min(first, observation.year), year);
  return year - firstYear;
}

export function parcelFootprints(lots: readonly Lot[], shapes: readonly Shape[]): Footprint[] {
  const byId = new Map(shapes.map((shape) => [shape.properties.id, shape]));
  return lots.flatMap(({ bbl, year, geometry_id }) => {
    const shape = geometry_id === null ? undefined : byId.get(geometry_id);
    return shape ? [{ key: `${year}/${bbl}`, lot: bbl, year, shape }] : [];
  });
}

function linkNeighbors(links: readonly ParcelLink[]) {
  const neighbors = new Map<string, string[]>();
  for (const { from, to } of links) {
    if (!neighbors.has(from)) neighbors.set(from, []);
    if (!neighbors.has(to)) neighbors.set(to, []);
    neighbors.get(from)!.push(to);
    neighbors.get(to)!.push(from);
  }
  return neighbors;
}

function connectedFootprints(neighbors: ReadonlyMap<string, string[]>, seeds: readonly string[]) {
  const connected = new Set(seeds);
  for (const key of connected) {
    for (const neighbor of neighbors.get(key) ?? []) connected.add(neighbor);
  }
  return connected;
}

export function parcelLineages(links: readonly ParcelLink[]) {
  const neighbors = linkNeighbors(links);
  const visited = new Set<string>();
  const lineages = new Map<string, string>();
  // The earliest observation, then the lowest BBL, identifies each connected lineage.
  for (const first of [...neighbors.keys()].sort()) {
    if (visited.has(first)) continue;
    const members = connectedFootprints(neighbors, [first]);
    const lotIds = new Set<string>();
    for (const key of members) {
      visited.add(key);
      lotIds.add(key.split('/')[1]);
    }
    if (lotIds.size < 2) continue;
    for (const key of members) lineages.set(key, first);
  }
  return lineages;
}

export function lineageLabel(key: string) {
  const [year, lot] = key.split('/');
  return `Lineage ${lot} (${year})`;
}

export function parcelHistory(
  footprints: readonly Footprint[],
  links: readonly ParcelLink[],
  years: readonly number[],
  lot: string,
  parents: ReadonlyMap<string, string>,
) {
  const connected = connectedFootprints(
    linkNeighbors(links),
    footprints.filter((item) => item.lot === lot).map(({ key }) => key),
  );
  const byYear = new Map<number, Footprint[]>();
  for (const item of footprints) {
    if (!connected.has(item.key)) continue;
    if (!byYear.has(item.year)) byYear.set(item.year, []);
    byYear.get(item.year)!.push(item);
  }
  const periods: Period[] = [];
  let previous = '';
  for (const year of years) {
    const lots = (byYear.get(year) ?? [])
      .sort((a, b) => a.lot.localeCompare(b.lot))
      .map((item) => ({ ...item, parent: parents.get(item.key) ?? null }));
    const signature = JSON.stringify(lots.map(({ lot, shape, parent }) => [lot, shape.properties.id, parent]));
    const last = periods[periods.length - 1];
    if (last && last.end + 1 === year && previous === signature) last.end = year;
    else periods.push({ start: year, end: year, lots });
    previous = signature;
  }
  return { periods, links: links.filter(({ from, to }) => connected.has(from) && connected.has(to)) };
}
