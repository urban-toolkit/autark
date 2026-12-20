import type { Geometry } from 'geojson';

// The receivers follow road centerlines. Sample long edges more than once.
export function sample(geometry: Geometry | null, out: number[][]) {
    if (!geometry) return;
    if (geometry.type === 'GeometryCollection') return geometry.geometries.forEach((g) => sample(g, out));
    const lines =
        geometry.type === 'LineString'
            ? [geometry.coordinates]
            : geometry.type === 'MultiLineString'
              ? geometry.coordinates
              : [];
    for (const line of lines)
        for (let i = 1; i < line.length; i++) {
            const [x, y] = line[i - 1];
            const dx = line[i][0] - x,
                dy = line[i][1] - y;
            const n = Math.ceil(Math.hypot(dx, dy) / 16);
            for (let j = 0; j < n; j++) out.push([x + (dx * (j + 0.5)) / n, y + (dy * (j + 0.5)) / n, 1.5]);
        }
}

// Ideal solar path at latitude 40.71°. Solar noon is due south.
// Treat grid north as true north for this neighborhood-scale approximation.
export function sun(hour: number, declination: number): [number, number, number] {
    const rad = Math.PI / 180;
    const h = (hour - 12) * 15 * rad,
        d = declination * rad,
        lat = 40.71 * rad;
    const meridian = Math.cos(d) * Math.cos(h);
    return [
        -Math.cos(d) * Math.sin(h),
        Math.sin(d) * Math.cos(lat) - meridian * Math.sin(lat),
        Math.sin(d) * Math.sin(lat) + meridian * Math.cos(lat),
    ];
}
