/** Options of {@link cogFixture}. */
export interface CogFixtureOptions {
    /** West, south, east, north in the file's CRS. */
    bounds: readonly [number, number, number, number];
    epsg?: number;
    pixelIsPoint?: boolean;
    noData?: number;
    /** Width and height of each level, finest first. */
    sizes?: readonly number[];
}

/**
 * An uncompressed float32 GeoTIFF with two bands and one 1-row strip per row.
 * At level `l`, band 0 is `1000 l + 100 row + column` and band 1 is its negative.
 */
export function cogFixture({ bounds: [west, south, east, north], epsg = 3857, pixelIsPoint = false, noData, sizes = [32, 16] }: CogFixtureOptions): ArrayBuffer {
    const bytes = new ArrayBuffer(65536);
    const view = new DataView(bytes);
    view.setUint16(0, 0x4949);
    view.setUint16(2, 42, true);
    view.setUint32(4, 8, true);
    let offset = 8;
    sizes.forEach((size, level) => {
        const pixel = [(east - west) / size, (north - south) / size];
        const shift = pixelIsPoint ? 0.5 : 0;
        const rowBytes = size * 2 * 4;
        const text = noData === undefined ? [] : [...`${noData}\0`].map(c => c.charCodeAt(0));
        const rows = Array.from({ length: size }, (_, row) => row);
        const tags: Array<[tag: number, type: 2 | 3 | 4 | 12, values: number[]]> = [
            [254, 4, [level ? 1 : 0]], [256, 4, [size]], [257, 4, [size]], [258, 3, [32, 32]], [259, 3, [1]], [262, 3, [1]],
            [273, 4, rows.map(row => offset + 2048 + row * rowBytes)], [277, 3, [2]], [278, 4, [1]], [279, 4, rows.map(() => rowBytes)],
            [339, 3, [3, 3]],
            [33550, 12, [pixel[0]!, pixel[1]!, 0]],
            [33922, 12, [0, 0, 0, west + shift * pixel[0]!, north - shift * pixel[1]!, 0]],
            [34735, 3, [1, 1, 0, 3, 1024, 0, 1, epsg === 4326 ? 2 : 1, 1025, 0, 1, pixelIsPoint ? 2 : 1, epsg === 4326 ? 2048 : 3072, 0, 1, epsg]],
            ...(text.length ? [[42113, 2, text] as [number, 2, number[]]] : []),
        ];
        view.setUint16(offset, tags.length, true);
        let payload = offset + 2 + tags.length * 12 + 4;
        tags.forEach(([tag, type, values], i) => {
            const field = offset + 2 + i * 12;
            const width = { 2: 1, 3: 2, 4: 4, 12: 8 }[type];
            view.setUint16(field, tag, true);
            view.setUint16(field + 2, type, true);
            view.setUint32(field + 4, values.length, true);
            let at = field + 8;
            if (width * values.length > 4) { view.setUint32(at, payload, true); at = payload; payload += width * values.length; }
            values.forEach((value, k) => {
                if (type === 2) view.setUint8(at + k, value);
                else if (type === 3) view.setUint16(at + k * 2, value, true);
                else if (type === 4) view.setUint32(at + k * 4, value, true);
                else view.setFloat64(at + k * 8, value, true);
            });
        });
        for (const row of rows) for (let column = 0; column < size; column++) {
            const value = 1000 * level + 100 * row + column;
            const at = offset + 2048 + row * rowBytes + column * 8;
            view.setFloat32(at, value, true);
            view.setFloat32(at + 4, -value, true);
        }
        const next = offset + 2048 + size * rowBytes;
        view.setUint32(offset + 2 + tags.length * 12, level + 1 < sizes.length ? next : 0, true);
        offset = next;
    });
    return bytes.slice(0, offset);
}

/** Answers a request for the fixture, including byte ranges. */
export function cogResponse(bytes: ArrayBuffer, init?: RequestInit): Response {
    const range = /bytes=(\d+)-(\d+)/.exec(new Headers(init?.headers).get('range') ?? '');
    if (!range) return new Response(bytes);
    const start = Number(range[1]);
    const end = Math.min(Number(range[2]) + 1, bytes.byteLength);
    return new Response(bytes.slice(start, end), { status: 206, headers: { 'content-range': `bytes ${start}-${end - 1}/${bytes.byteLength}` } });
}
