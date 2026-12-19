# Core public API

[Report and counting rules](../10-PUBLIC-API.md) · [Entry point](../../../autk-core/src/index.ts) · [Package manifest](../../../autk-core/package.json)

`@urban-toolkit/autk-core` at `cc8304f7` exposes 84 runtime names and 54 type-only names.

## Classes

| Class | Declared methods | Source |
| --- | ---: | --- |
| [`Camera`](#camera) | 28 | [`camera.ts`](../../../autk-core/src/camera.ts) |
| [`CameraMotion`](#cameramotion) | 6 | [`camera-motion.ts`](../../../autk-core/src/camera-motion.ts) |
| [`ColorMap`](#colormap) | 13 | [`colormap.ts`](../../../autk-core/src/colormap.ts) |
| [`EventEmitter`](#eventemitter) | 3 | [`event-emitter.ts`](../../../autk-core/src/event-emitter.ts) |
| [`FeatureIndex`](#featureindex) | 4 | [`feature-identity.ts`](../../../autk-core/src/feature-identity.ts) |
| [`NamedSelection`](#namedselection) | 9 | [`selection.ts`](../../../autk-core/src/selection.ts) |
| [`PolylineBuilder`](#polylinebuilder) | 1 | [`polyline-builder.ts`](../../../autk-core/src/polyline-builder.ts) |
| [`TriangulatorBuildings`](#triangulatorbuildings) | 2 | [`triangulator-buildings.ts`](../../../autk-core/src/triangulator-buildings.ts) |
| [`TriangulatorBuildingWithWindows`](#triangulatorbuildingwithwindows) | 3 | [`triangulator-windows.ts`](../../../autk-core/src/triangulator-windows.ts) |
| [`TriangulatorPoints`](#triangulatorpoints) | 1 | [`triangulator-points.ts`](../../../autk-core/src/triangulator-points.ts) |
| [`TriangulatorPolygons`](#triangulatorpolygons) | 12 | [`triangulator-polygons.ts`](../../../autk-core/src/triangulator-polygons.ts) |
| [`TriangulatorPolylines`](#triangulatorpolylines) | 6 | [`triangulator-polylines.ts`](../../../autk-core/src/triangulator-polylines.ts) |
| [`TriangulatorRaster`](#triangulatorraster) | 1 | [`triangulator-raster.ts`](../../../autk-core/src/triangulator-raster.ts) |

### Camera

```typescript
class Camera {
    constructor(params?: CameraData);
    resetCamera(wUp: number[], wLookAt: number[], wEye: number[], far?: number, near?: number): void;
    getProjectionMatrix(): mat4;
    getEye(): [
        number,
        number,
        number
    ];
    getLookAt(): [
        number,
        number,
        number
    ];
    getUp(): [
        number,
        number,
        number
    ];
    getFovyRadians(): number;
    getNear(): number;
    getFar(): number;
    getViewportHeight(): number;
    getViewportWidth(): number;
    getViewProjectionMatrix(): Float32Array;
    getWorldRayDirection(x: number, y: number): [
        number,
        number,
        number
    ];
    getGroundPoint(x: number, y: number, maxDistance: number): [
        number,
        number
    ];
    getGroundFootprint(reach: number): Array<[
        number,
        number
    ]>;
    setOrthographicBounds(left: number, right: number, bottom: number, top: number): void;
    setProjection(projection: CameraProjection): void;
    getProjection(): CameraProjection;
    saveState(): CameraState;
    restoreState(state: CameraState): void;
    getModelViewMatrix(): mat4;
    resize(width: number, height: number): void;
    zoom(delta: number, x: number, y: number): void;
    translate(dx: number, dy: number): void;
    yaw(delta: number): void;
    pitch(delta: number): void;
    getZoomScale(): number;
    update(): void;
    static buildViewProjection(p: ViewProjectionParams): Float32Array;
}
```

### CameraMotion

```typescript
class CameraMotion {
    zoomOut(factor: number, durationSec: number): this;
    zoomIn(factor: number, durationSec: number): this;
    pitch(degrees: number, durationSec: number, pan?: number): this;
    yaw(degrees: number, durationSec: number): this;
    roll(degrees: number, durationSec: number): this;
    play(camera: Camera): Promise<void>;
}
```

### ColorMap

```typescript
class ColorMap {
    static getColor(value: number, color: ColorScale, domain?: SamplingDomain): ColorRGB;
    static getColorFunction(color: ColorScale, domain?: SamplingDomain): (value: number) => ColorRGB;
    static getColorMap(color: ColorScale, res?: number, domain?: SamplingDomain): ColorTEX;
    static getColorArray(color: ColorScale, res?: number, domain?: SamplingDomain): ColorRGB[];
    static rgbToHex(color: ColorRGB): ColorHEX;
    static hexToRgb(color: ColorHEX): ColorRGB;
    static computeMinMaxRange(values: number[] | TypedArray): [
        number,
        number
    ];
    static isCategorical(scale: ColorScale): boolean;
    static getCategoricalSchemeSize(scale: ColorScale): number | null;
    static getSamplingDomain(scale: ColorScale, domain?: ResolvedDomain): SamplingDomain | undefined;
    static validatePalette(palette: CustomColorPalette): void;
    static computeLabels(domain: ResolvedDomain): string[];
    static resolveDomainFromData(values: number[] | string[] | TypedArray, config: ColorMapConfig): ResolvedDomain;
}
```

### EventEmitter

```typescript
class EventEmitter<Events extends Record<string, unknown>> {
    on<K extends keyof Events>(event: K, listener: EventListener<Events[K]>): void;
    off<K extends keyof Events>(event: K, listener: EventListener<Events[K]>): void;
    emit<K extends keyof Events>(event: K, payload: Events[K]): void;
}
```

### FeatureIndex

```typescript
class FeatureIndex {
    constructor(collection: Collection);
    idAt(position: number): AutkId | undefined;
    indexOf(autkId: AutkId): number | undefined;
    idsAt(positions: readonly number[]): AutkId[];
    positionsOf(autkIds: readonly AutkId[]): number[];
}
```

### NamedSelection

```typescript
class NamedSelection {
    readonly events: EventEmitter<NamedSelectionEvents>;
    constructor(_name: string, _color: string);
    get name(): string;
    set name(name: string);
    get color(): string;
    set color(color: string);
    get places(): readonly Place[];
    get flows(): readonly Flow[];
    get isEmpty(): boolean;
    addPlace(place: Place): boolean;
    removePlace(place: Place, options?: {
        cascadeFlows?: boolean;
    }): boolean;
    moveRegion(ring: Ring, delta: LonLat): boolean;
    hasPlace(place: Place): boolean;
    hasFlow(flow: Pick<Flow, "from" | "to">): boolean;
    addFlow(flow: Flow): boolean;
    removeFlow(flow: Pick<Flow, "from" | "to">): boolean;
    undo(): boolean;
    clear(): void;
}
```

### PolylineBuilder

```typescript
class PolylineBuilder {
    static build(geojson: FeatureCollection<Geometry | null>, origin: number[], layerId?: string, role?: "polylines" | "roads", pack?: boolean): PolylineData;
}
```

### TriangulatorBuildings

```typescript
class TriangulatorBuildings {
    static buildMesh(geojson: FeatureCollection<Geometry | null>, origin: number[], allowZeroHeightBuildings?: boolean, layerId?: string): [
        LayerGeometry[],
        LayerComponent[]
    ];
    static buildPackedMesh(geojson: FeatureCollection<Geometry | null>, origin: number[], allowZeroHeightBuildings?: boolean, layerId?: string): {
        geometry: {
            position: Float32Array<ArrayBufferLike>;
            indices: Uint32Array<ArrayBufferLike>;
        };
        components: LayerComponent[];
    };
}
```

### TriangulatorBuildingWithWindows

```typescript
class TriangulatorBuildingWithWindows {
    static buildMesh(geojson: FeatureCollection<Geometry | null>, origin: number[], floors: number): [
        LayerGeometry[],
        LayerComponent[]
    ];
    static buildWindowLayout(source: FeatureCollection<Geometry | null>, floors: number): BuildingWindowLayoutResult;
    static resolveHeight(feature: Feature<Geometry | null, GeoJsonProperties>): number;
}
```

### TriangulatorPoints

```typescript
class TriangulatorPoints {
    static readonly quad: Float32Array<ArrayBuffer>;
    static readonly indices: Uint32Array<ArrayBuffer>;
    static readonly expansionWGSL: string;
    static buildInstances(geojson: FeatureCollection<Geometry | null>, origin: number[], layerId?: string): PointInstancesData;
}
```

### TriangulatorPolygons

```typescript
class TriangulatorPolygons {
    static buildMesh(geojson: FeatureCollection<Geometry | null>, origin: number[], layerId?: string, packed?: boolean): [
        LayerGeometry[],
        LayerComponent[]
    ];
    static buildBorder(geojson: FeatureCollection, origin: number[], packed?: boolean): [
        LayerBorder[],
        LayerBorderComponent[]
    ];
    static lineStringToMesh(feature: Feature, origin: number[]): {
        flatCoords: number[];
        flatIds: number[];
    }[];
    static lineStringToBorderMesh(feature: Feature, origin: number[]): {
        flatCoords: number[];
        flatIds: number[];
    }[];
    static multiLineStringToMesh(feature: Feature, origin: number[]): {
        flatCoords: number[];
        flatIds: number[];
    }[];
    static multiLineStringToBorderMesh(feature: Feature, origin: number[]): {
        flatCoords: number[];
        flatIds: number[];
    }[];
    static polygonToMesh(feature: Feature, origin: number[]): {
        flatCoords: number[];
        flatIds: number[];
    }[];
    static polygonToBorderMesh(feature: Feature, origin: number[]): {
        flatCoords: number[];
        flatIds: number[];
    }[];
    static multiPolygonToMesh(feature: Feature, origin: number[]): {
        flatCoords: number[];
        flatIds: number[];
    }[];
    static multiPolygonToBorderMesh(feature: Feature, origin: number[]): {
        flatCoords: number[];
        flatIds: number[];
    }[];
    static geometryCollectionToMesh(feature: Feature, origin: number[], featureIndex: number, diagnostics?: GeometryDiagnostics): {
        flatCoords: number[];
        flatIds: number[];
    }[];
    static geometryCollectionToBorderMesh(feature: Feature, origin: number[], featureIndex: number, diagnostics?: GeometryDiagnostics): {
        flatCoords: number[];
        flatIds: number[];
    }[];
}
```

### TriangulatorPolylines

```typescript
class TriangulatorPolylines {
    static offset: number;
    static readonly ROAD_HALF_WIDTH_BY_HIGHWAY: Record<string, number>;
    static readonly DEFAULT_ROAD_HALF_WIDTH: number;
    static readonly defaultOffsetResolver: (_feature: Feature, _featureIndex: number) => number;
    static buildMesh(geojson: FeatureCollection<Geometry | null>, origin: number[], resolveOffset?: (feature: Feature, featureIndex: number) => number, layerId?: string, role?: "polylines" | "roads"): [
        LayerGeometry[],
        LayerComponent[]
    ];
    static lineStringToPolyline(feature: Feature, origin: number[], offset: number): {
        flatCoords: number[];
        flatIds: number[];
    }[];
    static multiLineStringToPolyline(feature: Feature, origin: number[], offset: number): {
        flatCoords: number[];
        flatIds: number[];
    }[];
    static geometryCollectionToPolyline(feature: Feature, origin: number[], offset: number, featureIndex: number, diagnostics?: GeometryDiagnostics): {
        flatCoords: number[];
        flatIds: number[];
    }[];
    static resolveRoadHalfWidth(feature: Feature): number;
    static normalizeRoadHighwayValue(highway: unknown): string | null;
}
```

### TriangulatorRaster

```typescript
class TriangulatorRaster {
    static buildMesh(geotiff: FeatureCollection<Geometry | null>, origin: number[]): [
        LayerGeometry[],
        LayerComponent[]
    ];
}
```

## Functions

[`building-feature.ts`](../../../autk-core/src/building-feature.ts)

```typescript
function isBuildingCandidate(feature: Feature<Geometry | null>): boolean;
function normalizeBuildingFeature(feature: Feature<Geometry | null>): Feature<GeometryCollection>;
function resolveBuildingParts(feature: Feature<Geometry | null>): {
    baseMeters: number;
    wall: BuildingWall;
    geometry: Geometry;
    geometryIndex: number;
    properties: Record<string, unknown>;
}[];
```

[`collection-changes.ts`](../../../autk-core/src/collection-changes.ts)

```typescript
function applyCollectionChanges<G extends Geometry | null>(base: FeatureCollection<G>, edits: readonly PropertyEdit[]): {
    collection: FeatureCollection<G>;
    summary: ChangeSummary;
};
```

[`crs.ts`](../../../autk-core/src/crs.ts)

```typescript
function clampLatitude(latitude: number): number;
function createCoordinateTransform(sourceCrs: string, targetCrs: string): (position: Position) => Position;
function crsMetresPerUnit(crs: string): number | null;
function crsScaleAt(crs: string, origin: readonly [
    number,
    number
]): {
    x: number;
    y: number;
};
function crsToLonLat(crs: string, x: number, y: number): [
    number,
    number
];
function isSupportedCrs(value: unknown): value is string;
function latToMercatorY(latitude: number): number;
function lonLatToCrs(crs: string, longitude: number, latitude: number): [
    number,
    number
];
function mercatorYToLat(y: number): number;
function registerCrs(name: string, definition: string): void;
function reprojectBounds(bounds: readonly [
    number,
    number,
    number,
    number
], sourceCrs: string, targetCrs: string): [
    number,
    number,
    number,
    number
];
function reprojectPosition(position: Position, sourceCrs: string, targetCrs: string): Position;
```

[`elevation-validation.ts`](../../../autk-core/src/elevation-validation.ts)

```typescript
function assessElevationSample(value: number, ring: readonly number[], spacing: number, options: ResolvedElevationValidation): ElevationAssessment | undefined;
function isPotentialElevationOutlier(value: number, a: number, b: number, c: number, d: number, tolerance: number): boolean;
function replaceElevationDiscontinuity(value: number, coarse: number, neighbors: readonly number[], spacing: number, options: ResolvedElevationValidation): number;
function replaceElevationOutlier(value: number, assessment: ElevationAssessment, coarse?: number): number;
function resolveElevationValidation(options?: false | ElevationValidationOptions): ResolvedElevationValidation | undefined;
function validateElevationGrid(data: Float32Array, width: number, height: number, spacing: number, options: ResolvedElevationValidation): {
    values: Float32Array<ArrayBuffer>;
    stats: ElevationValidationStats;
};
```

[`feature-identity.ts`](../../../autk-core/src/feature-identity.ts)

```typescript
function allocateFeatureId(): AutkId;
function ensureAutkIds(collection: Collection): void;
function reserveAutkIds(count: number): AutkId;
function validateSuppliedAutkIds(collection: Collection): void;
```

[`heightfield.ts`](../../../autk-core/src/heightfield.ts)

```typescript
function heightfieldFromRaster(collection: FeatureCollection<Geometry | null>, property: string, origin: readonly number[], preserveNoData?: boolean): Heightfield;
```

[`predicate.ts`](../../../autk-core/src/predicate.ts)

```typescript
function evaluateFilter(filter: ParsedFilter, row: Row): Truth;
function parseFilter(input: unknown, fields: Readonly<Record<string, Kind>>, { nulls }: {
    nulls: NullPolicy;
}): ParsedFilter;
```

[`reproject-geojson.ts`](../../../autk-core/src/reproject-geojson.ts)

```typescript
function reprojectFeatureCollection(collection: FeatureCollection<Geometry | null>, sourceCrs: string, targetCrs: string): FeatureCollection<Geometry | null>;
```

[`selection.ts`](../../../autk-core/src/selection.ts)

```typescript
function placeKey(place: Place): string;
function pointInGeometry(pt: LonLat, geometry: Geometry | null | undefined): boolean;
function pointInRing(pt: LonLat, ring: number[][]): boolean;
function ringKey(ring: Ring): string;
function samePlace(a: Place, b: Place): boolean;
```

[`terrain-surface.ts`](../../../autk-core/src/terrain-surface.ts)

```typescript
function buildTerrainSurface(sources: readonly TerrainSurfaceGeometry[], sampleSpacing: number): TerrainSurfaceMesh;
```

[`transfer-function.ts`](../../../autk-core/src/transfer-function.ts)

```typescript
function buildTransferContext(values: number[], config?: TransferFunction): TransferContext;
function computeAlphaByte(value: number, context: TransferContext): number;
```

[`utils-data.ts`](../../../autk-core/src/utils-data.ts)

```typescript
function isNumericLike(value: unknown): boolean;
function valueAtPath(item: unknown, path: string): unknown;
```

[`utils-geojson.ts`](../../../autk-core/src/utils-geojson.ts)

```typescript
function computeBoundingBox(source: FeatureCollection | Geometry | null): BoundingBox | null;
function computeGeometryCentroid(geometry: Geometry | null): [
    number,
    number,
    number
] | null;
function computeIntersectingClusterIds(items: Array<{
    id: number | string;
    geometry: Geometry | null | undefined;
}>): Map<string, number>;
function computeOrigin(geojson: FeatureCollection): [
    number,
    number
];
function isFeatureCollection(data: unknown): data is FeatureCollection;
function resolveCollectionBounds(collection: FeatureCollection<Geometry | null>): BoundingBox | null;
```

[`utils-geometry.ts`](../../../autk-core/src/utils-geometry.ts)

```typescript
function offsetPolyline(points: number[][], distance: number): [
    number,
    number
][];
```

[`utils-layer.ts`](../../../autk-core/src/utils-layer.ts)

```typescript
function assertVectorLayerType(value: unknown, id: string): asserts value is VectorLayerType;
function inferCollectionLayerType(collection: FeatureCollection<Geometry | null>, layerId: string): ReturnType<typeof mapGeometryTypeToLayerType>;
function inferGeometryFamily(collection: FeatureCollection<Geometry | null>): "points" | "polygons" | "polylines" | "mixed" | undefined;
function isLayerType(value: string): value is LayerType;
function mapGeometryTypeToLayerType(geometryType: Geometry['type']): Extract<LayerType, 'points' | 'polygons' | 'polylines'>;
function resolveRenderLayerType(collection: FeatureCollection<Geometry | null>, id: string, renderer: 'map' | 'compute', explicit?: LayerType | null): VectorLayerType;
function validateGeometry(geometry: Geometry | null, index: number, child?: boolean): void;
```

[`utils-math.ts`](../../../autk-core/src/utils-math.ts)

```typescript
function bilerp(a: number, b: number, c: number, d: number, u: number, v: number): number;
function clamp(value: number, min: number, max: number): number;
function nextPowerOfTwo(value: number): number;
```

## Enums and constants

[`colormap.ts`](../../../autk-core/src/colormap.ts)

```typescript
const DEFAULT_COLORMAP_RESOLUTION = 256;
```

[`crs.ts`](../../../autk-core/src/crs.ts)

```typescript
const EARTH_RADIUS = 6378137;
const WEB_MERCATOR_EXTENT: number;
const WEB_MERCATOR_MAX_LAT = 85.0511287798066;
```

[`defaults.ts`](../../../autk-core/src/defaults.ts)

```typescript
const DEFAULT_WORKSPACE_CRS = "EPSG:3395";
```

[`index.ts`](../../../autk-core/src/index.ts)

```typescript
const buildingExpansionWGSL: string;
const polylineExpansionWGSL: string;
```

[`selection.ts`](../../../autk-core/src/selection.ts)

```typescript
enum SelectionEvent {
    CHANGE = "change"
}
```

[`transfer-function.ts`](../../../autk-core/src/transfer-function.ts)

```typescript
const DEFAULT_TRANSFER_FUNCTION: RequiredTransferFunction;
```

[`types-colormap.ts`](../../../autk-core/src/types-colormap.ts)

```typescript
enum ColorMapDomainStrategy {
    USER = "user",
    MIN_MAX = "minMax",
    PERCENTILE = "percentile"
}
enum ColorMapInterpolator {
    CAT_ACCENT = "schemeAccent",
    CAT_DARK2 = "schemeDark2",
    CAT_CATEGORY10 = "schemeCategory10",
    CAT_OBSERVABLE10 = "schemeObservable10",
    CAT_PAIRED = "schemePaired",
    CAT_PASTEL1 = "schemePastel1",
    CAT_PASTEL2 = "schemePastel2",
    CAT_SET1 = "schemeSet1",
    CAT_SET2 = "schemeSet2",
    CAT_SET3 = "schemeSet3",
    CAT_TABLEAU10 = "schemeTableau10",
    SEQ_REDS = "interpolateReds",
    SEQ_BLUES = "interpolateBlues",
    SEQ_GREENS = "interpolateGreens",
    SEQ_GREYS = "interpolateGreys",
    SEQ_ORANGES = "interpolateOranges",
    SEQ_PURPLES = "interpolatePurples",
    SEQ_TURBO = "interpolateTurbo",
    SEQ_VIRIDIS = "interpolateViridis",
    SEQ_INFERNO = "interpolateInferno",
    SEQ_MAGMA = "interpolateMagma",
    SEQ_PLASMA = "interpolatePlasma",
    SEQ_CIVIDIS = "interpolateCividis",
    SEQ_WARM = "interpolateWarm",
    SEQ_COOL = "interpolateCool",
    SEQ_CUBEHELIX_DEFAULT = "interpolateCubehelixDefault",
    SEQ_BU_GN = "interpolateBuGn",
    SEQ_BU_PU = "interpolateBuPu",
    SEQ_GN_BU = "interpolateGnBu",
    SEQ_OR_RD = "interpolateOrRd",
    SEQ_PU_BU_GN = "interpolatePuBuGn",
    SEQ_PU_BU = "interpolatePuBu",
    SEQ_PU_RD = "interpolatePuRd",
    SEQ_RD_PU = "interpolateRdPu",
    SEQ_YL_GN_BU = "interpolateYlGnBu",
    SEQ_YL_GN = "interpolateYlGn",
    SEQ_YL_OR_BR = "interpolateYlOrBr",
    SEQ_YL_OR_RD = "interpolateYlOrRd",
    DIV_BR_BG = "interpolateBrBG",
    DIV_PR_GN = "interpolatePRGn",
    DIV_PI_YG = "interpolatePiYG",
    DIV_PU_OR = "interpolatePuOr",
    DIV_RED_BLUE = "interpolateRdBu",
    DIV_RED_GREY = "interpolateRdGy",
    DIV_RED_YELLOW_BLUE = "interpolateRdYlBu",
    DIV_RED_YELLOW_GREEN = "interpolateRdYlGn",
    DIV_SPECTRAL = "interpolateSpectral"
}
```

[`types-layer.ts`](../../../autk-core/src/types-layer.ts)

```typescript
const LAYER_TYPE_VALUES: readonly LayerType[];
const OSM_BASE_LAYER_ORDER: readonly LayerType[];
```

[`utils-layer.ts`](../../../autk-core/src/utils-layer.ts)

```typescript
const DEFAULT_LINE_WIDTH = 12;
```

## Type-only exports

Each link opens the source that defines the listed types.

| Source | Names |
| --- | --- |
| [`building-feature.ts`](../../../autk-core/src/building-feature.ts) | `BuildingPartProperties`, `BuildingWall` |
| [`camera.ts`](../../../autk-core/src/camera.ts) | `CameraData`, `CameraProjection`, `CameraState`, `ViewProjectionParams` |
| [`collection-changes.ts`](../../../autk-core/src/collection-changes.ts) | `ChangeSummary`, `PropertyEdit` |
| [`colormap.ts`](../../../autk-core/src/colormap.ts) | `CategoricalDomain`, `ColorScale`, `DivergingDomain`, `SamplingDomain`, `SequentialDomain` |
| [`elevation-validation.ts`](../../../autk-core/src/elevation-validation.ts) | `ElevationAssessment`, `ElevationValidationOptions`, `ElevationValidationStats`, `ResolvedElevationValidation` |
| [`event-emitter.ts`](../../../autk-core/src/event-emitter.ts) | `EventListener`, `SelectionData` |
| [`feature-identity.ts`](../../../autk-core/src/feature-identity.ts) | `AutkId` |
| [`heightfield.ts`](../../../autk-core/src/heightfield.ts) | `Heightfield` |
| [`polyline-builder.ts`](../../../autk-core/src/polyline-builder.ts) | `PolylineData` |
| [`predicate.ts`](../../../autk-core/src/predicate.ts) | `Filter`, `ParsedFilter` |
| [`selection.ts`](../../../autk-core/src/selection.ts) | `Flow`, `LonLat`, `NamedSelectionEvents`, `Place`, `Ring` |
| [`terrain-surface.ts`](../../../autk-core/src/terrain-surface.ts) | `TerrainSurfaceGeometry`, `TerrainSurfaceMesh` |
| [`transfer-function.ts`](../../../autk-core/src/transfer-function.ts) | `RequiredTransferFunction`, `TransferContext`, `TransferFunction` |
| [`triangulator-points.ts`](../../../autk-core/src/triangulator-points.ts) | `PointInstancesData` |
| [`triangulator-windows.ts`](../../../autk-core/src/triangulator-windows.ts) | `BuildingWindowLayoutEntry`, `BuildingWindowLayoutResult` |
| [`types-buffer.ts`](../../../autk-core/src/types-buffer.ts) | `TypedArray`, `TypedArrayConstructor` |
| [`types-colormap.ts`](../../../autk-core/src/types-colormap.ts) | `ColorHEX`, `ColorMapConfig`, `ColorMapDomainSpec`, `ColorMapOptions`, `ColorRGB`, `ColorTEX`, `CustomColorPalette`, `ResolvedDomain` |
| [`types-layer.ts`](../../../autk-core/src/types-layer.ts) | `BoundingBox`, `LayerType` |
| [`types-mesh.ts`](../../../autk-core/src/types-mesh.ts) | `LayerBorder`, `LayerBorderComponent`, `LayerComponent`, `LayerGeometry` |
| [`utils-layer.ts`](../../../autk-core/src/utils-layer.ts) | `VectorLayerType` |
