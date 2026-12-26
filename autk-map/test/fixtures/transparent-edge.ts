/** Return the partially covered pixels in a scan across an image boundary. */
export function transparentEdge(length: number, sample: (offset: number) => number[], label: string): number[][] {
    const edge = Array.from({ length }, (_, i) => sample(i)).filter(([, , , alpha]) => alpha > 0 && alpha < 255);
    if (!edge.length) throw new Error(`${label} has no partially transparent pixels`);
    return edge;
}
