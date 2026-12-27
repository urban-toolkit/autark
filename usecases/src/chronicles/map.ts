import { AutkMap, MapEvent, TILE_SOURCES, type MapPickGesture } from '@urban-toolkit/autk-map';
import {
  ColorMap,
  indexFeatures,
  type AutkId,
  lonLatToCrs,
  reprojectBounds,
  type CameraState,
  type ColorMapConfig,
} from '@urban-toolkit/autk-core';
import { easeCubicInOut, interpolateNumber, interpolateZoom } from 'd3';
import { mat3, quat, vec3 } from 'gl-matrix';
import type { FeatureCollection, Polygon, MultiPolygon } from 'geojson';
import { applyCameraPose, readCameraPose, type CameraPose } from '../shared/camera-param';
import type { LotShapes, Neighborhoods } from './data';
import { lineageLabel } from './parcel-history';

import { missingColor, type HistoryColorScale } from './color';

type MapProps = {
  id: string;
  label: string;
  value: number | null;
  parent?: string | null;
  lineage?: string | null;
};
export type MapCollection = FeatureCollection<Polygon | MultiPolygon, MapProps>;
type MapViewport = { left: number; top: number; right: number; bottom: number };
type Bounds = [number, number, number, number];
type Framing = { fit?: boolean; animate?: boolean; pose?: CameraPose | null; focus?: string | null };
const FRAME_DURATION_MS = 550;
const CLICK_CENTER_DELAY_MS = 350;

function bounds(collection: FeatureCollection<Polygon | MultiPolygon>): Bounds {
  let xmin = Infinity,
    ymin = Infinity,
    xmax = -Infinity,
    ymax = -Infinity;
  const include = ([x, y]: number[]) => {
    xmin = Math.min(xmin, x);
    ymin = Math.min(ymin, y);
    xmax = Math.max(xmax, x);
    ymax = Math.max(ymax, y);
  };
  for (const { geometry } of collection.features) {
    const polygons = geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates;
    for (const rings of polygons) for (const ring of rings) ring.forEach(include);
  }
  return [xmin, ymin, xmax, ymax];
}

export class ChroniclesMap {
  private readonly map: AutkMap;
  private byId = new Map<AutkId, MapProps>();
  private byKey = new Map<string, AutkId>();
  private active: MapCollection | null = null;
  private cameraFrame = 0;
  private pendingCenter: ReturnType<typeof setTimeout> | undefined;
  private readonly layer = 'MapPLUTO';
  private readonly outlineLayers = new Set<string>();

  constructor(private readonly canvas: HTMLCanvasElement) {
    this.map = new AutkMap(canvas, {
      pickOn: 'both',
      touchOrbit: 'twist',
      showUi: { menu: false, selection: false, legend: false },
    });
  }

  get interactionColors() {
    return {
      selection: ColorMap.rgbToHex(this.map.style.getHighlightColor()),
      hover: ColorMap.rgbToHex(this.map.style.getHoverColor()),
    };
  }

  async init(neighborhoods: Neighborhoods) {
    await this.map.init();
    this.map.style.setInvalidValueColor(missingColor);
    // Keep the Brooklyn origin so that camera positions from existing links still work.
    const brooklyn = neighborhoods.features.filter((feature) => feature.properties.id.startsWith('BK'));
    if (brooklyn.length) {
      this.map.loadCollection('Brooklyn extent', {
        collection: { type: 'FeatureCollection', features: brooklyn },
        sourceCrs: 'EPSG:4326',
      });
    }
    this.map.loadCollection('NYC neighborhoods', {
      collection: neighborhoods,
      sourceCrs: 'EPSG:4326',
      type: 'polygons',
    });
    this.map.updateRenderInfo('NYC neighborhoods', {
      color: { r: 169, g: 175, b: 183, alpha: 1 },
      strokeColor: { r: 119, g: 127, b: 139, alpha: 1 },
      opacity: 0.25,
      isClick: false,
      isHover: false,
    });
    if (brooklyn.length) this.map.removeLayer('Brooklyn extent');
    try {
      this.map.loadTiles('Light gray basemap', { source: TILE_SOURCES.esriWorldLightGray });
    } catch (error) {
      console.warn('Basemap unavailable', error);
    }
  }

  onCameraEnd(save: (pose: CameraPose) => void) {
    this.map.events.on(MapEvent.CAMERA, ({ phase, source }) => {
      this.stopCameraMotion();
      if (phase === 'end' && source === 'pointer') save(readCameraPose(this.map));
    });
  }

  onPick(pick: (id: string | null, gesture: MapPickGesture) => void) {
    this.map.events.on(MapEvent.CLICK, ({ kind, layerId, hit, gesture }) => {
      if (kind !== 'feature') return;
      if (layerId !== this.layer || !gesture) return;
      this.cancelPendingCenter();
      pick(this.featureId(hit), gesture);
    });
  }

  onHover(hover: (id: string | null) => void) {
    this.map.events.on(MapEvent.HOVER, ({ kind, layerId, selection, source }) => {
      if (kind !== 'feature') return;
      if (layerId === this.layer && source === 'pointer') hover(this.featureId(selection[0]));
    });
  }

  private featureId(sessionId: AutkId | null | undefined) {
    return sessionId == null ? null : (this.byId.get(sessionId)?.id ?? null);
  }

  show(
    collection: MapCollection,
    scale: HistoryColorScale,
    format: (n: number) => string,
    parentColors?: ColorMapConfig,
  ) {
    if (this.active) this.map.removeLayer(this.layer);
    this.active = null;
    this.byId.clear();
    this.byKey.clear();
    if (!collection.features.length) {
      this.map.draw();
      return;
    }
    this.map.loadCollection(this.layer, { collection, sourceCrs: 'EPSG:4326', type: 'polygons' });
    const hasValues = collection.features.some(({ properties }) =>
      parentColors ? properties.lineage != null : properties.value !== null && Number.isFinite(properties.value),
    );
    if (hasValues) {
      this.map.updateColorMap(this.layer, { colorMap: parentColors ?? scale.config });
      this.map.updateThematic(this.layer, {
        collection,
        property: parentColors ? 'properties.lineage' : 'properties.value',
      });
    }
    this.map.updateRenderInfo(this.layer, {
      opacity: 0.9,
      highlightBorder: true,
      isClick: true,
      isHover: true,
      isColorMap: hasValues,
      color: this.map.style.getInvalidValueColor(),
    });
    for (const [id, feature] of indexFeatures(collection)) {
      this.byId.set(id, feature.properties);
      this.byKey.set(feature.properties.id, id);
    }
    this.map.setTooltip(this.layer, (sessionId) => {
      const item = this.byId.get(sessionId);
      if (!item) return null;
      const description = parentColors
        ? item.parent
          ? `Parent BBL ${item.parent}`
          : 'No inferred parent'
        : item.value === null
          ? 'No value'
          : format(item.value);
      return `${item.label} · ${description}${parentColors && item.lineage ? ` · ${lineageLabel(item.lineage)}` : ''}`;
    });
    this.active = collection;
    if (this.outlineLayers.size) this.map.setLayerOrder([this.layer, ...this.outlineLayers]);
    this.map.draw();
  }

  addLotOutlines(area: string, features: LotShapes['features']) {
    if (!features.length) return;
    const layer = `Lot outlines · ${area}`;
    this.map.loadCollection(layer, {
      collection: { type: 'FeatureCollection', features },
      sourceCrs: 'EPSG:4326',
      type: 'polygons',
    });
    this.outlineLayers.add(layer);
    this.map.updateRenderInfo(layer, {
      showFill: false,
      strokeColor: { r: 59, g: 72, b: 84, alpha: 1 },
      opacity: 0.45,
      isClick: false,
      isHover: false,
    });
    this.map.draw();
  }

  clearLotOutlines() {
    if (!this.outlineLayers.size) return;
    for (const layer of this.outlineLayers) this.map.removeLayer(layer);
    this.outlineLayers.clear();
    this.map.setLayerOrder([]);
  }

  frame(viewport: MapViewport, { fit = true, animate = false, pose, focus }: Framing = {}) {
    const collection = this.active;
    const hasBounds = fit && collection?.features.length;
    const feature = focus ? this.active?.features.find(({ properties }) => properties.id === focus) : undefined;
    if (!hasBounds && !pose && !feature) return;
    this.stopCameraMotion();
    const camera = this.map.camera;
    const motion = animate && !matchMedia('(prefers-reduced-motion: reduce)').matches;
    const start = motion ? camera.saveState() : null;
    if (start) camera.update();
    const startRotation = start ? this.cameraRotation() : null;

    if (pose) {
      applyCameraPose(this.map, pose);
      camera.update();
    } else {
      const crs = this.map.workspaceCrs;
      if (hasBounds) this.fitBounds(reprojectBounds(bounds(collection), 'EPSG:4326', crs), viewport);
      if (feature) {
        const world = reprojectBounds(bounds({ type: 'FeatureCollection', features: [feature] }), 'EPSG:4326', crs);
        if (!this.centerBounds(world, viewport)) this.fitBounds(world, viewport);
      }
    }
    if (start && startRotation) this.animateCamera(start, startRotation);
  }

  center(id: string | null, viewport: MapViewport, defer = false) {
    this.cancelPendingCenter();
    if (id === null) {
      this.stopCameraMotion();
      return;
    }
    const move = () => this.frame(viewport, { fit: false, animate: true, focus: id });
    // Keep the feature under the pointer while a second click can turn a pick into a drill-down.
    if (defer) this.pendingCenter = setTimeout(move, CLICK_CENTER_DELAY_MS);
    else move();
  }

  private centerBounds([left, bottom, right, top]: Bounds, viewport: MapViewport): boolean {
    const x = (viewport.left + viewport.right) / 2;
    const y = (viewport.top + viewport.bottom) / 2;
    const ground = this.map.screenToLonLat(x, y);
    if (!ground) return false;

    const [gx, gy] = lonLatToCrs(this.map.workspaceCrs, ground[0], ground[1]);
    const dx = (left + right) / 2 - gx;
    const dy = (bottom + top) / 2 - gy;
    const camera = this.map.camera;
    const pose = camera.saveState();
    const fixed = pose.orthographicBounds;
    camera.restoreState({
      ...pose,
      eye: [pose.eye[0] + dx, pose.eye[1] + dy, pose.eye[2]],
      lookAt: [pose.lookAt[0] + dx, pose.lookAt[1] + dy, pose.lookAt[2]],
      orthographicBounds: fixed
        ? { left: fixed.left + dx, right: fixed.right + dx, bottom: fixed.bottom + dy, top: fixed.top + dy }
        : null,
    });
    return true;
  }

  private fitBounds(world: Bounds, viewport: MapViewport) {
    const [left, bottom, right, top] = world;
    const { width, height } = this.canvas.getBoundingClientRect();
    const scale = Math.max(
      Math.max(12, (right - left) * 1.18) / Math.max(1, viewport.right - viewport.left),
      Math.max(12, (top - bottom) * 1.18) / Math.max(1, viewport.bottom - viewport.top),
    );
    const x = (left + right) / 2;
    const y = (bottom + top) / 2;
    const halfWidth = (width * scale) / 2;
    const halfHeight = (height * scale) / 2;
    this.map.fitBounds([x - halfWidth, y - halfHeight, x + halfWidth, y + halfHeight]);
    // Use the fitted camera to account for the map's own fitting margin.
    this.centerBounds(world, viewport);
  }

  private cameraRotation() {
    const basis = mat3.fromMat4(mat3.create(), this.map.camera.getModelViewMatrix());
    const view = quat.fromMat3(quat.create(), basis);
    quat.normalize(view, view);
    return quat.conjugate(view, view);
  }

  private animateCamera(start: CameraState, startRotation: quat) {
    const camera = this.map.camera;
    const target = camera.saveState();
    if (start.projection !== target.projection || start.orthographicBounds || target.orthographicBounds) return;
    if (JSON.stringify(start) === JSON.stringify(target)) return;

    const targetRotation = this.cameraRotation();
    const rotation = quat.create();
    const move = interpolateZoom(
      [start.eye[0], start.eye[1], start.framingDistance],
      [target.eye[0], target.eye[1], target.framingDistance],
    );
    const relativeHeight = interpolateNumber(
      start.eye[2] / start.framingDistance,
      target.eye[2] / target.framingDistance,
    );
    const near = interpolateNumber(start.near, target.near);
    const fovy = interpolateNumber(start.fovyRadians, target.fovyRadians);
    const started = performance.now();

    // fitBounds computes the destination synchronously. Put back the starting view before the next draw.
    camera.restoreState(start);
    const tick = (now: number) => {
      const progress = Math.max(0, Math.min((now - started) / FRAME_DURATION_MS, 1));
      if (progress >= 1) {
        this.cameraFrame = 0;
        camera.restoreState(target);
        return;
      }
      const t = easeCubicInOut(progress);
      const [x, y, distance] = move(t);
      const eye = [x, y, distance * relativeHeight(t)];
      const direction: CameraState['direction'] = [0, 0, -1];
      const up: [number, number, number] = [0, 1, 0];
      quat.slerp(rotation, startRotation, targetRotation, t);
      vec3.transformQuat(direction, direction, rotation);
      vec3.transformQuat(up, up, rotation);
      camera.restoreState({
        ...target,
        eye,
        up,
        direction,
        lookAt: eye.map((coordinate, axis) => coordinate + direction[axis] * distance),
        framingDistance: distance,
        fovyRadians: fovy(t),
        near: near(t),
        far: Math.max(start.far, target.far, eye[2] * 1.1),
      });
      this.cameraFrame = requestAnimationFrame(tick);
    };
    this.cameraFrame = requestAnimationFrame(tick);
  }

  private stopCameraMotion() {
    this.cancelPendingCenter();
    cancelAnimationFrame(this.cameraFrame);
    this.cameraFrame = 0;
  }

  private cancelPendingCenter() {
    clearTimeout(this.pendingCenter);
    this.pendingCenter = undefined;
  }

  pick(id: string | null) {
    if (!this.active) return;
    this.map.setSelection(this.layer, this.sessionIds(id));
    this.map.draw();
  }

  hoverLots(ids: readonly string[]) {
    if (this.active)
      this.map.setHover(
        this.layer,
        ids.flatMap((id) => this.sessionIds(id)),
      );
  }

  private sessionIds(id: string | null) {
    const sessionId = id === null ? undefined : this.byKey.get(id);
    return sessionId === undefined ? [] : [sessionId];
  }

  destroy() {
    this.stopCameraMotion();
    this.map.destroy();
  }
}
