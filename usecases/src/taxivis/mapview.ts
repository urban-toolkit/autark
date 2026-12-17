// The map: gray tiles, neighborhoods to pick, and the layers each refresh rebuilds (regions, arrows, a heat
// map, pickup and dropoff dots). Reads the answers; asks no questions.
import * as d3 from 'd3';
import { TILE_SOURCES } from '@urban-toolkit/autk-map';
import type { Feature, FeatureCollection, Geometry, Point } from 'geojson';
import { DENSITY_COLORS, DROPOFF_COLOR, ENDPOINT_LABELS, HEAT_RES, HEAT_ROW0_IS_SOUTH, MANHATTAN, PICKUP_COLOR, PICK_LAYER, POINT_SIZE, gray } from './config';
import { fmt, rgb, type Result, type WorkspaceState } from './state';
import { ColorMapDomainStrategy } from '@urban-toolkit/autk-core';
import type { Place } from '@urban-toolkit/autk-core';
import { lonLatToMerc } from './proj';

// ---------- layers ----------
export function featureCollection<G extends Geometry>(features: Feature<G>[]): FeatureCollection<G> { return { type: 'FeatureCollection', features }; }

export function createMapView(state: WorkspaceState) {
  const { S, hoodFeature, hoodId, mult } = state;
  let dynamicLayers: string[] = [];                              // layers rebuilt on every refresh

  function removeLayers(ids: string[]) { for (const id of ids) { try { S.map.removeLayer(id); } catch { /* not there */ } } }

  function neighborhoodFeature(place: Place): Feature<Geometry> | undefined {
    return place.kind === 'feature' ? hoodFeature.get(Number(place.id)) : undefined;
  }

  /**
   * The heat map as one scalar band: the square root of each cell's share of the busiest cell, 0 where there is no trip. The map
   * applies the shared density colors and makes it more opaque where there are more trips, so empty cells vanish.
   */
  function heatCollection(grids: [number, number, number][][]): FeatureCollection<null> {
    const sum = new Float32Array(HEAT_RES * HEAT_RES);
    for (const cells of grids) for (const [i, j, n] of cells) sum[j * HEAT_RES + i] += n;
    let max = 1;
    for (const v of sum) if (v > max) max = v;
    const band = new Float32Array(HEAT_RES * HEAT_RES);
    for (let j = 0; j < HEAT_RES; j++) {
      const row = HEAT_ROW0_IS_SOUTH ? j : HEAT_RES - 1 - j;
      for (let i = 0; i < HEAT_RES; i++) band[row * HEAT_RES + i] = Math.sqrt(sum[j * HEAT_RES + i] / max);
    }
    return {
      type: 'FeatureCollection', bbox: S.heatBbox,
      features: [{ type: 'Feature', geometry: null, properties: { rasterResX: HEAT_RES, rasterResY: HEAT_RES, band_1: band } }],
    } as unknown as FeatureCollection<null>;
  }
  const densityColorMap = {
    type: 'sequential' as const,
    colors: DENSITY_COLORS,
    domainSpec: { type: ColorMapDomainStrategy.USER as const, params: [0, 1] },
  };
  /** Opacity grows with the band from 0 (no trips), steeply at first so that sparse cells still show. */
  const HEAT_OPACITY = { mode: 'far-zero' as const, zeroCenter: 0, opacityMin: 0, opacityMax: 1, gamma: 0.5 };

  /** Trips per neighborhood id, summed over every query, as the latest refresh found them (the neighborhood map). */
  const hoodCounts = new Map<number, number>();

  /** Color neighborhoods on a continuous scale from zero to the largest endpoint count. */
  function addHoodLayer(results: Result[], add: (id: string) => void) {
    hoodCounts.clear();
    for (const r of results) for (const [h, n] of r.hoods ?? []) hoodCounts.set(h, (hoodCounts.get(h) ?? 0) + n);
    const max = d3.max(hoodCounts.values());
    if (!max) return;
    const collection = featureCollection(S.hoods.features.map((f, i) => ({
      ...f, properties: { ...(f.properties ?? {}), v: Math.sqrt((hoodCounts.get(hoodId(i)) ?? 0) / max) },
    })));
    S.map.loadCollection('hood-counts', { collection, type: 'polygons' });
    S.map.updateColorMap('hood-counts', { colorMap: densityColorMap });
    S.map.updateThematic('hood-counts', { collection, property: 'properties.v' });
    S.map.updateRenderInfo('hood-counts', { opacity: 0.95, isColorMap: true, showBorders: true, strokeColor: gray(255) });
    // neighborhoods without a trip are left out, so the map shows where the trips are
    const hidden = S.hoods.features.flatMap((_, i) => (hoodCounts.get(hoodId(i)) ? [] : [i]));
    S.map.setSkipped('hood-counts', S.map.getFeatureIndex('hood-counts').idsAt(hidden));
    add('hood-counts');
  }

  /** Name the neighborhood in every display mode. Add counts in Neighborhoods mode. */
  function hoodTooltip(index: number): string | null {
    const name = S.hoodNames[hoodId(index) - 1];
    if (!name || S.map.selectionTool !== 'none') return null;
    if (S.showMode !== 'hoods') return name;
    const n = hoodCounts.get(hoodId(index)) ?? 0;
    return `${name}: ${ENDPOINT_LABELS[S.mapEndpoints]} · ${fmt(n * mult())}${S.estimate ? ' (est.)' : ''}`;
  }

  function updateMapLayers(results: Result[]) {
    removeLayers(dynamicLayers);
    dynamicLayers = [];
    const add = (id: string) => dynamicLayers.push(id);
    addHoodLayer(results, add);
    // Native selections draw their regions and arrows. Keep the query colors on the neighborhoods they reference.
    for (const r of results) {
      if (!r.q) continue;
      const places = [...r.q.sel.places, ...r.q.sel.flows.flatMap(f => [f.from, f.to])];
      const features = [...new Set(places.map(neighborhoodFeature).filter((f): f is Feature<Geometry> => !!f))];
      if (!features.length) continue;
      const id = `query-neighborhoods-${r.q.id}`;
      S.map.loadCollection(id, { collection: featureCollection(features), type: 'polygons' });
      S.map.updateRenderInfo(id, { color: rgb(r.color), opacity: 0.28, isColorMap: false });
      add(id);
    }
    // one heat map for every query shown that way, then the dots: pickups blue, dropoffs orange, whichever query they belong to
    const heats = results.filter(r => r.heat).map(r => r.heat!);
    if (heats.length) {
      const heat = heatCollection(heats);
      S.map.loadCollection('heat', { collection: heat, type: 'raster', property: 'band_1' });
      S.map.updateColorMap('heat', { colorMap: densityColorMap });
      S.map.updateRaster('heat', { collection: heat, property: 'band_1', transferFunction: HEAT_OPACITY });
      S.map.updateRenderInfo('heat', { opacity: 0.9 });
      add('heat');
    }
    for (const [kind, color] of [[0, PICKUP_COLOR], [1, DROPOFF_COLOR]] as const) {
      const pts = results.flatMap(r => r.points.filter(p => p[2] === kind));
      if (!pts.length) continue;
      const id = kind === 0 ? 'trips-pickups' : 'trips-dropoffs';
      const feats: Feature<Point>[] = pts.map(([x, y]) => ({
        type: 'Feature', geometry: { type: 'Point', coordinates: lonLatToMerc(x, y) }, properties: {},
      }));
      S.map.loadCollection(id, { collection: featureCollection(feats), type: 'points' });
      S.map.updateRenderInfo(id, { color: rgb(color), opacity: 0.7, pointSize: POINT_SIZE, isColorMap: false });
      add(id);
    }
  }

  function fitManhattan() {
    const [x0, y0] = lonLatToMerc(MANHATTAN[0], MANHATTAN[1]);
    const [x1, y1] = lonLatToMerc(MANHATTAN[2], MANHATTAN[3]);
    S.map.fitBounds([x0, y0, x1, y1]);
  }

  function addLayers() {
    S.map.loadCollection(PICK_LAYER, { collection: S.hoods, type: 'polygons' });
    S.map.updateRenderInfo(PICK_LAYER, { color: gray(120), opacity: 0.1, isColorMap: false, isClick: true, isHover: true });
    S.map.setTooltip(PICK_LAYER, id => {
      const index = S.map.getFeatureIndex(PICK_LAYER).indexOf(id);
      return index === undefined ? null : hoodTooltip(index);
    });
    fitManhattan();
    S.map.loadTiles('base', { source: TILE_SOURCES.esriWorldLightGray });
    S.map.draw();
  }

  return { hoodCounts, addLayers, updateMapLayers };
}
