const MAX_PICKING_COMPONENTS = 0xffffff;

/** The zero RGB value is reserved for a miss. */
export function validatePickingComponentCount(count: number): void {
    if (count > MAX_PICKING_COMPONENTS) {
        throw new RangeError(`Picking supports at most ${MAX_PICKING_COMPONENTS} components per layer.`);
    }
}

export function encodePickingColor(component: number): [number, number, number] {
    const id = component + 1;
    return [(id & 0xff) / 255, ((id >> 8) & 0xff) / 255, ((id >> 16) & 0xff) / 255];
}

export function decodePickingColor(r: number, g: number, b: number): number {
    return ((r & 0xff) | ((g & 0xff) << 8) | ((b & 0xff) << 16)) - 1;
}
