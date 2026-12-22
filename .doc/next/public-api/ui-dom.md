# UI DOM controls public API

[Report and counting rules](../10-PUBLIC-API.md) · [Entry point](../../../autk-ui/src/dom.ts) · [Package manifest](../../../autk-ui/package.json)

`@urban-toolkit/autk-ui/dom` at `cc8304f7` exposes 26 runtime names and 23 type-only names.

This is a historical inventory. See the [current component catalog](../../../autk-ui/README.md#layouts--panels-urban-toolkitautk-uidom) and [current bindings](../../../autk-ui/README.md#bind-existing-controls) for the updated API.

## Functions

[`actions.ts`](../../../autk-ui/src/components/actions.ts)

```typescript
function button(options: ActionOptions): {
    element: HTMLButtonElement;
    dispose: () => void;
};
function buttonGroup(options: {
    label: string;
    buttons: readonly (ActionOptions | IconButtonOptions)[];
    className?: string;
}): {
    element: HTMLDivElement;
    buttons: {
        element: HTMLButtonElement;
        dispose: () => void;
    }[];
    dispose(): void;
};
function iconButton(options: IconButtonOptions): {
    element: HTMLButtonElement;
    dispose: () => void;
};
```

[`controls.ts`](../../../autk-ui/src/components/controls.ts)

```typescript
function rangeSlider<K extends string, F extends Fields & Record<K, Codec<number>>>(settings: Choices<F>, key: K, options: RangeSliderOptions): {
    element: HTMLDivElement;
    input: HTMLInputElement;
    readout: HTMLSpanElement;
    dispose(): void;
};
function segmented<K extends string, F extends Fields & Record<K, Choice<string>>>(settings: Choices<F>, key: K, options: ButtonOptions<F[K]['options'][number], Values<F>>): {
    element: HTMLDivElement;
    dispose(): void;
};
function tabs<K extends string, F extends Fields & Record<K, Choice<string>>>(settings: Choices<F>, key: K, options: TabsOptions<F[K]['options'][number]>): {
    element: HTMLDivElement;
    tablist: HTMLDivElement;
    panels: Record<F[K]["options"][number], HTMLDivElement>;
    dispose(): void;
};
function toggles<K extends string, F extends Fields & Record<K, ChoiceList<string>>>(settings: Choices<F>, key: K, options: ButtonOptions<F[K]['options'][number], Values<F>> & {
    minimum?: number;
}): {
    element: HTMLDivElement;
    dispose(): void;
};
```

[`feedback.ts`](../../../autk-ui/src/components/feedback.ts)

```typescript
function errorToast(): {
    element: HTMLDivElement;
    show(error: unknown): void;
    clear(): void;
    dispose(): void;
};
function guideBar(options: GuideBarOptions): {
    element: HTMLDivElement;
    setDefault(message: string): void;
    setHint(message: string): void;
    reset(): void;
    dispose(): void;
};
function loadingOverlay(options: LoadingOverlayOptions): {
    element: HTMLDivElement;
    setState(message: string, note?: string): void;
    showError(message: string, note?: string): void;
    hide(): void;
    show(): void;
    dispose(): void;
};
function progressBanner(options?: ProgressBannerOptions): {
    element: HTMLDivElement;
    cancelButton: HTMLButtonElement | undefined;
    show(message: string): void;
    setMessage(message: string): void;
    hide(): void;
    dispose(): void;
};
```

[`form-controls.ts`](../../../autk-ui/src/components/inputs.ts)

```typescript
function checkbox<K extends string, F extends Fields & Record<K, Codec<boolean>>>(view: Choices<F>, key: K, options: FieldControlOptions<Values<F>>): {
    element: HTMLLabelElement;
    input: HTMLInputElement;
    dispose: () => void;
};
function dateInput<K extends string, F extends Fields & Record<K, Codec<string>>>(view: Choices<F>, key: K, options: EditableControlOptions<Values<F>> & {
    min?: string;
    max?: string;
}): {
    element: HTMLInputElement;
    input: HTMLInputElement;
    dispose: () => void;
};
function multiSelect<K extends string, F extends Fields & Record<K, ChoiceList<string>>>(view: Choices<F>, key: K, options: SelectOptions<F[K]['options'][number], Values<F>> & {
    minimum?: number;
}): {
    element: HTMLSelectElement;
    dispose: () => void;
};
function numberInput<K extends string, F extends Fields & Record<K, Codec<number | null>>>(view: Choices<F>, key: K, options: NumberInputOptions<Values<F>>): {
    element: HTMLInputElement;
    input: HTMLInputElement;
    dispose: () => void;
};
function rangeInterval<K extends string, F extends Fields & Record<K, Codec<Interval>>>(view: Choices<F>, key: K, options: RangeIntervalOptions<Values<F>>): {
    element: HTMLFieldSetElement;
    lower: HTMLInputElement;
    upper: HTMLInputElement;
    readout: HTMLSpanElement;
    dispose: () => void;
};
function select<K extends string, F extends Fields & Record<K, Choice<string>>>(view: Choices<F>, key: K, options: SelectOptions<F[K]['options'][number], Values<F>>): {
    element: HTMLSelectElement;
    dispose: () => void;
};
function textInput<K extends string, F extends Fields & Record<K, Codec<string>>>(view: Choices<F>, key: K, options: EditableControlOptions<Values<F>> & {
    maxLength?: number;
}): {
    element: HTMLInputElement;
    input: HTMLInputElement;
    dispose: () => void;
};
```

[`layout.ts`](../../../autk-ui/src/layout/workspace.ts)

```typescript
function bar(options?: BarOptions): {
    element: HTMLDivElement;
    append(...nodes: (Node | string)[]): void;
    addSeparator(): HTMLSpanElement;
    dispose(): void;
};
function drawer(options: DrawerOptions): {
    element: HTMLElement;
    header: HTMLElement;
    body: HTMLDivElement;
    closeButton: HTMLButtonElement;
    isOpen: () => boolean;
    setOpen: (next: boolean) => void;
    setTitle(title: string): void;
    setBottomClearance(px: number): void;
    dispose(): void;
};
function floatingLayout(options?: FloatingLayoutOptions): {
    element: HTMLDivElement;
    stage: HTMLDivElement;
    slots: FloatingSlots;
    setBottomRightOffset(px: number): void;
    dispose(): void;
};
function gridLayout<const Area extends string = string>(options: GridLayoutOptions<Area>): {
    element: HTMLDivElement;
    slots: Record<Area, HTMLDivElement>;
    dispose(): void;
};
function kpiGrid(): {
    element: HTMLDivElement;
    render(tiles: readonly KpiTile[]): void;
    clear(): void;
    dispose(): void;
};
function modal(options: ModalOptions): {
    element: HTMLDivElement;
    dialog: HTMLDivElement;
    header: HTMLElement;
    body: HTMLDivElement;
    footer: HTMLElement;
    closeButton: HTMLButtonElement;
    isOpen: () => boolean;
    setOpen: (next: boolean, notify?: boolean) => void;
    setTitle(title: string): void;
    dispose(): void;
};
function panel(options?: PanelOptions): {
    element: HTMLElement;
    header: HTMLElement | null;
    body: HTMLDivElement;
    setTitle(title: string): void;
    setSubtitle(subtitle: string): void;
    dispose(): void;
};
function popover(options: PopoverOptions): {
    element: HTMLDivElement;
    header: HTMLElement | null;
    body: HTMLDivElement;
    isOpen: () => boolean;
    setOpen: (next: boolean) => void;
    toggle(): void;
    reposition: () => void;
    dispose(): void;
};
```

## Type-only exports

Each link opens the source that defines the listed types.

| Source | Names |
| --- | --- |
| [`actions.ts`](../../../autk-ui/src/components/actions.ts) | `ActionOptions`, `IconButtonOptions` |
| [`controls.ts`](../../../autk-ui/src/components/controls.ts) | `ButtonOptions`, `RangeSliderOptions`, `TabsOptions` |
| [`feedback.ts`](../../../autk-ui/src/components/feedback.ts) | `GuideBarOptions`, `LoadingOverlayOptions`, `ProgressBannerOptions` |
| [`form-controls.ts`](../../../autk-ui/src/components/inputs.ts) | `EditableControlOptions`, `FieldControlOptions`, `NumberInputOptions`, `RangeIntervalOptions`, `SelectOptions` |
| [`layout.ts`](../../../autk-ui/src/layout/workspace.ts) | `BarOptions`, `DrawerOptions`, `FloatingLayoutOptions`, `FloatingSlots`, `GridLayoutOptions`, `KpiTile`, `ModalOptions`, `PanelOptions`, `PopoverOptions`, `PopoverPlacement` |
