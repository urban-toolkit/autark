# UI public API

[Report and counting rules](../10-PUBLIC-API.md) · [Entry point](../../../autk-ui/src/index.ts) · [Package manifest](../../../autk-ui/package.json)

`@urban-toolkit/autk-ui` at `cc8304f7` exposes 22 runtime names and 15 type-only names.

See the separate [DOM entry point](ui-dom.md) for controls.

## Classes

| Class | Declared methods | Source |
| --- | ---: | --- |
| [`Latest`](#latest) | 2 | [`latest.ts`](../../../autk-ui/src/coordination/latest.ts) |
| [`Opening`](#opening) | 2 | [`latest.ts`](../../../autk-ui/src/coordination/latest.ts) |

### Latest

```typescript
class Latest {
    start(): Current;
    cancel(): void;
}
```

### Opening

```typescript
class Opening<T> {
    constructor(dispose: (item: T) => void);
    open(start: () => Promise<T>, ready: (item: T) => void): Promise<T | null>;
    close(): void;
}
```

## Functions

[`camera-param.ts`](../../../autk-ui/src/state/camera-param.ts)

```typescript
function cameraParam(): Codec<CameraPose | null>;
function normalizeCameraPose(value: CameraSnapshot | readonly number[]): CameraPose | null;
```

[`choices.ts`](../../../autk-ui/src/state/choices.ts)

```typescript
function choices<const F extends Fields>(fields: F, { edit }?: {
    edit?: (patch: Partial<Values<F>>, previous: Values<F>) => Partial<Values<F>>;
}): Choices<F>;
```

[`codecs.ts`](../../../autk-ui/src/state/codecs.ts)

```typescript
function choice<const T extends string>(options: readonly T[], fallback: NoInfer<T>): Choice<T>;
function custom<T>(parse: Codec<T>['parse'], format: Codec<T>['format']): Codec<T>;
function date({ fallback }: {
    fallback: string;
}): Codec<string>;
function decimal<F extends number | null>({ min, max, fallback, }: IntegerOptions & {
    fallback: F;
}): Codec<F extends null ? number | null : number>;
function flag(): Codec<boolean>;
function integer<F extends number | null>({ min, max, fallback, }: IntegerOptions & {
    fallback: F;
}): Codec<F extends null ? number | null : number>;
function interval({ min, max, fallback }: IntegerOptions & {
    fallback: Interval;
}): Codec<Interval>;
function list<T extends string>(item: Choice<T>, fallback?: readonly NoInfer<T>[], { order, minimum }?: {
    order?: 'given' | 'options';
    minimum?: number;
}): ChoiceList<T>;
function numbers(count: number, { valid, digits, }?: {
    valid?: (values: readonly number[]) => boolean;
    digits?: number | readonly number[];
}): Codec<readonly number[] | null>;
function omitDefault<C extends Codec<any>>(codec: C): C;
function optional<T>(codec: Codec<T>): Codec<T | null>;
function text({ fallback, maxLength }?: {
    fallback?: string | undefined;
    maxLength?: number | undefined;
}): Codec<string>;
```

[`regions.ts`](../../../autk-ui/src/state/regions.ts)

```typescript
function polygonsParam(options: RingOptions): Codec<readonly (readonly Ring[])[]>;
function ringParam({ digits, separator, requireClosed, geographic }: RingOptions): Codec<Ring | null>;
function ringsParam(options: RingOptions): Codec<readonly Ring[]>;
```

[`selection.ts`](../../../autk-ui/src/coordination/linked.ts)

```typescript
function linked<T>({ initial, equals }: {
    initial: T;
    equals?: (previous: T, next: T) => boolean;
}): {
    readonly value: T;
    connect: (id: PropertyKey, receive: (value: T) => void, { replay }?: {
        replay?: boolean | undefined;
    }) => () => void;
    publish(next: T, source?: PropertyKey): void;
};
```

[`url.ts`](../../../autk-ui/src/state/url.ts)

```typescript
function bindUrl<F extends Fields>(settings: Choices<F>, { part, history }?: UrlOptions, browser?: UrlBrowser): () => void;
```

## Type-only exports

Each link opens the source that defines the listed types.

| Source | Names |
| --- | --- |
| [`camera-param.ts`](../../../autk-ui/src/state/camera-param.ts) | `CameraPose`, `CameraSnapshot` |
| [`choices.ts`](../../../autk-ui/src/state/choices.ts) | `ChangeOptions`, `Choices`, `Fields`, `HistoryMode`, `Values` |
| [`codecs.ts`](../../../autk-ui/src/state/codecs.ts) | `Choice`, `ChoiceList`, `Codec`, `Interval` |
| [`latest.ts`](../../../autk-ui/src/coordination/latest.ts) | `Current` |
| [`regions.ts`](../../../autk-ui/src/state/regions.ts) | `RingOptions` |
| [`url.ts`](../../../autk-ui/src/state/url.ts) | `UrlBrowser`, `UrlOptions` |
