import type { FeatureCollection, Geometry, Polygon } from 'geojson';
import { describe, expect, it, vi } from 'vitest';
import { buildBuildingPartMesh } from '../../../../src/triangulator-roofs';
import { resolveBuildingParts, TriangulatorBuildingWithWindows, TriangulatorBuildings } from '../../../../src';

const square = (x: number): Polygon => ({
  type: 'Polygon',
  coordinates: [[[x, 0], [x + 2, 0], [x + 2, 2], [x, 2], [x, 0]]],
});

function buildings(geometries: Geometry[], properties: Record<string, unknown> = {}): FeatureCollection {
  return {
    type: 'FeatureCollection',
    features: [{ type: 'Feature', ...{ autkId: 81 }, id: 'building-a', geometry: { type: 'GeometryCollection', geometries }, properties }],
  };
}

// Vertical walls project to zero. For a ground-level building only the roof contributes.
function projectedArea(meshes: ReturnType<typeof TriangulatorBuildings.buildMesh>[0], level?: number, facing?: 'up' | 'down') {
  let area = 0;
  for (const { position, indices } of meshes) {
    expect(position.every(Number.isFinite)).toBe(true);
    expect(indices!.every(i => i < position.length / 3)).toBe(true);
    for (let i = 0; i < indices!.length; i += 3) {
      const a = indices![i] * 3, b = indices![i + 1] * 3, c = indices![i + 2] * 3;
      if (level !== undefined && [a, b, c].some(index => position[index + 2] !== level)) continue;
      const crossZ = (position[b] - position[a]) * (position[c + 1] - position[a + 1])
        - (position[c] - position[a]) * (position[b + 1] - position[a + 1]);
      if (facing) expect(Math.sign(crossZ)).toBe(facing === 'up' ? 1 : -1);
      area += Math.abs(crossZ) / 2;
    }
  }
  return area;
}

describe('building parts share one feature identity', () => {
  it.each([1, 2, 5])('triangulates %i original parts with inherited attributes', (count) => {
    const input = buildings(Array.from({ length: count }, (_, i) => square(i * 3)), { height: 12 });
    const before = structuredClone(input);
    const [meshes, components] = TriangulatorBuildings.buildMesh(input, [0, 0]);
    expect(meshes.length).toBeGreaterThanOrEqual(count);
    expect(new Set(meshes.map(m => m.autkId))).toEqual(new Set([81]));
    expect(components).toHaveLength(1);
    expect(components[0].featureId).toBe('building-a');
    expect(components[0].nPoints).toBe(meshes.reduce((n, m) => n + m.position.length / 3, 0));
    expect(components[0].nTriangles).toBe(meshes.reduce((n, m) => n + m.indices!.length / 3, 0));
    expect(input).toEqual(before);
  });

  it('uses geometryIndex rather than the order of part metadata', () => {
    const [meshes] = TriangulatorBuildings.buildMesh(buildings([square(0), square(3)], {
      height: 50,
      parts: [{ geometryIndex: 1, height: 25, min_height: 5 }, { geometryIndex: 0, height: 12 }],
    }), [0, 0]);
    const heights = [[], []] as number[][];
    for (const mesh of meshes) {
      for (let i = 0; i < mesh.position.length; i += 3) {
        heights[mesh.position[i] < 3 ? 0 : 1].push(mesh.position[i + 2]);
      }
    }
    expect(Math.max(...heights[0])).toBe(12);
    expect(Math.min(...heights[0])).toBe(0);
    expect(Math.max(...heights[1])).toBe(25);
    expect(Math.min(...heights[1])).toBe(5);
  });

  it('rejects building parts without explicit indices', () => {
    expect(() => TriangulatorBuildings.buildMesh(buildings([square(0)], { parts: [{ height: 10 }] }), [0, 0]))
      .toThrow(/geometryIndex/);
  });

  it.each([null, undefined, '', '  '])('skips empty height and base tags (%j) when resolving a wall', empty => {
    const wall = (properties: Record<string, unknown>) =>
      resolveBuildingParts(buildings([square(0)], properties).features[0])[0].wall;
    expect(wall({ height: 20, min_height: empty })).toEqual({
      status: 'valid', topMeters: 20, baseMeters: 0, topTag: 'height', baseTag: null,
    });
    expect(wall({ height: empty, 'building:levels': '9', min_height: empty, min_level: 2 })).toEqual({
      status: 'valid', topMeters: expect.closeTo(30.6), baseMeters: 6.8,
      topTag: 'building:levels', baseTag: 'min_level',
    });
    expect(wall({ height: empty, min_height: empty }).status).toBe('missing');
  });

  it('inherits empty part tags and overrides each wall elevation independently', () => {
    const input = buildings([square(0), square(3), square(6), square(9)], {
      height: 20, min_height: 5,
      parts: [
        { geometryIndex: 2, 'building:levels': null, min_height: 0, min_level: 2 },
        { geometryIndex: 0, height: null, min_height: '  ' },
        { geometryIndex: 1, height: '', levels: 3, min_level: undefined },
        { geometryIndex: 3, height: 'bad', levels: 9 },
      ],
    });
    const before = structuredClone(input);
    const parts = resolveBuildingParts(input.features[0]);
    expect(parts.map(part => part.wall)).toMatchObject([
      { status: 'valid', topMeters: 20, baseMeters: 5 },
      { status: 'valid', topTag: 'levels', topMeters: 10.2, baseMeters: 5 },
      { status: 'valid', topMeters: 20, baseTag: 'min_height', baseMeters: 0 },
      { status: 'invalid' },
    ]);
    expect(input).toEqual(before);
  });

  it('allows part levels to override a building height, without treating zero as missing', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const [meshes] = TriangulatorBuildings.buildMesh(buildings([square(0), square(3)], {
        height: 50,
        parts: [{ geometryIndex: 0, 'building:levels': 2 }, { geometryIndex: 1, height: 0 }],
      }), [0, 0]);
      expect(meshes.length).toBeGreaterThan(0);
      expect(Math.max(...meshes.flatMap(m => Array.from(m.position).filter((_, i) => i % 3 === 2)))).toBeCloseTo(6.8);
      expect(meshes.every(m => Array.from(m.position).filter((_, i) => i % 3 === 0).every(x => x < 3))).toBe(true);
    } finally {
      warn.mockRestore();
    }
  });

  it('uses fallback only for missing height, never an explicit zero', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const random = vi.spyOn(Math, 'random').mockReturnValue(0.5);
    try {
      const [missing] = TriangulatorBuildings.buildMesh(buildings([square(0)]), [0, 0], true);
      expect(missing.length).toBeGreaterThan(0);
      expect(random).toHaveBeenCalledOnce();
      random.mockClear();
      const [zero] = TriangulatorBuildings.buildMesh(buildings([square(0)], { height: 0 }), [0, 0], true);
      expect(zero).toEqual([]);
      expect(random).not.toHaveBeenCalled();
    } finally {
      warn.mockRestore();
      random.mockRestore();
    }
  });

  it.each([
    [{ geometryIndex: 2, height: 10 }],
    [{ geometryIndex: -1, height: 10 }],
    [{ geometryIndex: 0.5, height: 10 }],
    [{ geometryIndex: 0, height: 10 }, { geometryIndex: 0, height: 20 }],
    [{ geometryIndex: 0, height: 10 }, { height: 20 }],
  ].map(parts => ({ parts })))('rejects ambiguous or invalid part indices: %j', ({ parts }) => {
    expect(() => TriangulatorBuildings.buildMesh(buildings([square(0), square(3)], { parts }), [0, 0])).toThrow(/geometryIndex/);
  });

  it('rejects nested building collections instead of silently skipping them', () => {
    expect(() => TriangulatorBuildings.buildMesh(buildings([{ type: 'GeometryCollection', geometries: [square(0)] }], {
      height: 10,
    }), [0, 0])).toThrow(/nested/i);
  });

  it('keeps polygon holes out of the roof mesh', () => {
    const polygon: Polygon = {
      type: 'Polygon',
      coordinates: [
        [[0, 0], [10, 0], [10, 10], [0, 10], [0, 0]],
        [[3, 3], [3, 7], [7, 7], [7, 3], [3, 3]],
      ],
    };
    const [meshes] = TriangulatorBuildings.buildMesh(buildings([polygon], { height: 10 }), [0, 0]);
    expect(projectedArea(meshes, 10)).toBeCloseTo(84);
  });
});

describe('contiguous building geometry', () => {
  it.each(['flat', 'pyramidal'])('orients the underside of a raised %s building downward', shape => {
    const outer = [[0, 0], [10, 0], [10, 10], [0, 10], [0, 0]];
    const hole = [[3, 3], [3, 7], [7, 7], [7, 3], [3, 3]];
    const rings = shape === 'flat' ? [outer, hole] : [outer];
    for (const coordinates of [rings, rings.map(ring => [...ring].reverse())]) {
      const input = buildings([{ type: 'Polygon', coordinates }], {
        height: 10, min_height: 5, 'roof:shape': shape, 'roof:height': 2,
      });
      const [meshes] = TriangulatorBuildings.buildMesh(input, [0, 0]);
      const { geometry } = TriangulatorBuildings.buildPackedMesh(input, [0, 0]);
      for (const output of [meshes, [geometry]]) {
        expect(projectedArea(output, 5, 'down')).toBeCloseTo(shape === 'flat' ? 84 : 100);
        if (shape === 'flat') expect(projectedArea(output, 10, 'up')).toBeCloseTo(84);
      }
    }
  });

  it.each([0, 3])('keeps both caps and one set of duplicate walls with holes for base %i', base => {
    const outer = [[0, 0], [0, 10], [10, 10], [10, 0], [0, 0]];
    const hole = [[2, 2], [4, 2], [4, 4], [2, 4], [2, 2]];
    const properties = { height: 12, min_height: base };
    for (const rings of [[outer, hole], [[...outer].reverse(), [...hole].reverse()]]) {
      const polygon: Polygon = { type: 'Polygon', coordinates: rings.map(ring =>
        ring.map(([x, y]) => [x + 100000, y - 200000])) };
      const input = buildings([polygon, polygon], properties);
      const expected = buildBuildingPartMesh(rings as [number, number][][], base, 12, properties);
      const { geometry, components } = TriangulatorBuildings.buildPackedMesh(input, [100000, -200000]);
      const [legacy] = TriangulatorBuildings.buildMesh(input, [100000, -200000]);
      let vertex = 0, index = 0;
      // The second identical part retains its roof and optional floor only.
      const chunks = [...expected, ...expected.slice(1)];
      expect(legacy).toHaveLength(chunks.length);
      for (const [i, part] of chunks.entries()) {
        const xyz = new Float32Array(part.flatCoords);
        expect(legacy[i].position).toEqual(xyz);
        expect(legacy[i].indices).toEqual(new Uint32Array(part.flatIds));
        expect(geometry.position.slice(vertex * 3, vertex * 3 + xyz.length)).toEqual(xyz);
        expect(geometry.indices.slice(index, index + part.flatIds.length)).toEqual(
          Uint32Array.from(part.flatIds, id => id + vertex));
        vertex += xyz.length / 3;
        index += part.flatIds.length;
      }
      expect(components[0]).toMatchObject({ autkId: 81, nPoints: vertex, nTriangles: index / 3 });
    }
  });
});

describe('projected building units', () => {
  const crs = '+proj=utm +zone=18 +datum=WGS84 +units=us-ft +no_defs';
  const feet = 3937 / 1200;
  const polygon: Polygon = { type: 'Polygon', coordinates: [[[0, 0], [60, 0], [60, 60], [0, 60], [0, 0]]] };

  it.each([undefined, 2])('converts wall elevations and handles roof height %s', roofHeight => {
    const source = buildings([polygon], {
      height: 30, min_height: 3, 'roof:shape': 'pyramidal', 'roof:height': roofHeight, 'roof:angle': 45,
    });
    const packed = TriangulatorBuildings.buildPackedMesh(source, [0, 0], false, 'houses', undefined, crs);
    const [chunks] = TriangulatorBuildings.buildMesh(source, [0, 0], false, 'houses', crs);
    for (const xyz of [packed.geometry.position, chunks.flatMap(chunk => Array.from(chunk.position))]) {
      const z = xyz.filter((_, i) => i % 3 === 2);
      expect(Math.min(...z)).toBeCloseTo(3 * feet);
      expect(Math.max(...z)).toBeCloseTo(30 * feet + (roofHeight ? roofHeight * feet : 30));
    }
  });

  it('places windows in the same linear units as the walls', () => {
    const source = buildings([polygon], { height: 30, min_height: 10 });
    const { windows } = TriangulatorBuildingWithWindows.buildWindowLayout(source, 2, crs);
    expect(windows).toHaveLength(4 * 3 * 2);
    expect(windows[0].center[2]).toBeCloseTo(15 * feet);
    expect(windows[0].height).toBeCloseTo(10 * feet);
    expect(windows[0].buildingHeight).toBeCloseTo(30 * feet);
  });
});

describe('non-flat roofs through the public building triangulator', () => {
  it.each(['dome', 'round', 'skillion', 'gabled', 'hipped', 'mansard'])(
    'keeps the footprint and roof rise for a %s roof in local coordinates',
    shape => {
      const footprint: Polygon = {
        type: 'Polygon',
        coordinates: [[[100, 200], [120, 200], [120, 210], [100, 210], [100, 200]]],
      };
      const input = buildings([footprint], { height: 12, 'roof:shape': shape, 'roof:height': 3 });
      const [meshes] = TriangulatorBuildings.buildMesh(input, [100, 200]);
      const highest = Math.max(...meshes.flatMap(mesh =>
        Array.from(mesh.indices!, index => mesh.position[index * 3 + 2])));
      expect(projectedArea(meshes)).toBeCloseTo(200, 4);
      expect(highest).toBeCloseTo(15, 4);
    },
  );
});
