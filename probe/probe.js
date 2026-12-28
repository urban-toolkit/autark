// What the probe page can do. v5 is npm's 5.0.0, next the build under test.
const read = async (name) => (await fetch(name)).json();
const points = (list) => ({ type: 'FeatureCollection', features: list.map((coordinates) => ({ type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates } })) });

/** A small town of random boxes: many edges at odd angles, few triangles. */
function town(count, seed = 1, spread = 400) {
  let state = seed;
  const random = () => ((state = (state * 1103515245 + 12345) % 2147483648) / 2147483648);
  return { type: 'FeatureCollection', features: Array.from({ length: count }, (_, i) => {
    const x = (random() - 0.5) * spread, y = (random() - 0.5) * spread, w = 4 + random() * 20, d = 4 + random() * 20, turn = random() * Math.PI, height = 5 + random() * 80;
    const ring = [[-w, -d], [w, -d], [w, d], [-w, d], [-w, -d]].map(([a, b]) => [x + a * Math.cos(turn) - b * Math.sin(turn), y + a * Math.sin(turn) + b * Math.cos(turn)]);
    return { type: 'Feature', properties: { height, building_id: 'b' + i }, geometry: { type: 'Polygon', coordinates: [ring] } };
  }) };
}
async function gpu() {
  const { vendor, architecture, device, description } = (await navigator.gpu.requestAdapter()).info;
  return { vendor, architecture, device, description };
}

/** The recorded scene, or a made-up town of the same size at the same place when there is none. */
async function theScene() {
  if ((await fetch('/urbane/scene-apart.json')).ok) return [await read('/urbane/scene-apart.json'), await read('/urbane/pieces-metres.json')];
  const [x, y] = [583351.85, 4507366.25], at = ([a, b]) => [a + x, b + y];
  const existing = town(6000, 7, 2800);
  for (const { geometry } of existing.features) geometry.coordinates = geometry.coordinates.map((ring) => ring.map(at));
  const pieces = town(1950, 11, 2000).features.map(({ geometry: { coordinates: [ring] } }) => ({ highway: 'residential', geometry: { type: 'LineString', coordinates: [at(ring[0]), at(ring[2])] } }));
  return [{ made: true, existing, origin: [x + 2957.78, y + 7617.41], viewpoints: points(Array.from({ length: 8 }, (_, i) => [x + 40 * Math.cos(i * 0.8), y + 40 * Math.sin(i * 0.8), 95])) }, pieces];
}

/** The passes that npm's 5.0.0 and the build under test must answer alike, to the last pixel. */
async function passes(heavy) {
  const [scene, pieces] = await theScene();
  const [x, y] = scene.viewpoints.features[0].geometry.coordinates, near = (c, r) => Math.hypot(c[0] - x, c[1] - y) < r;
  const eyes = pieces.map((p) => p.geometry.coordinates[0]).filter((c) => near(c, 1500)).map((c) => [c[0], c[1], 1.5]);
  const city = { id: 'city', type: 'buildings', collection: scene.existing };
  const street = { id: 'streets', type: 'roads', collection: { type: 'FeatureCollection', features: pieces.filter((p) => near(p.geometry.coordinates[0], 1500)).map((p) => ({ type: 'Feature', properties: { highway: p.highway }, geometry: p.geometry })) } };
  const [cx, cy] = scene.origin;
  const ground = { id: 'ground', type: 'polygons', collection: { type: 'FeatureCollection', features: [{ type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [[[x - 900, y - 900], [x + 900, y - 900], [x + 900, y + 900], [x - 900, y + 900], [x - 900, y - 900]]] } }] } };
  const withSky = { type: 'classes', includeBackground: true, backgroundLayerType: 'sky' };
  const few = { ...scene.existing, features: scene.existing.features.filter((_, i) => i % 13 === 0) };
  return {
    'sky, 1,950 looks': { layers: [city], coordinateOrigin: scene.origin, viewpoints: { collection: points(eyes), sampling: { directions: 1, pitchDeg: 90 } }, aggregation: withSky },
    'sky, own origin, 128 pixels': { layers: [city], viewpoints: { collection: points(eyes.slice(0, 700)), sampling: { directions: 1, pitchDeg: 90 } }, aggregation: withSky, tileSize: 128 },
    'three layers, 17,550 looks': { layers: [city, street, ground], coordinateOrigin: [cx, cy], viewpoints: { collection: points(eyes), sampling: { directions: 9, azimuthOffsetDeg: 11, pitchDeg: -4 } }, aggregation: withSky, tileSize: 32 },
    'views of each building, 288 looks': { layers: [{ ...city, objectIdProperty: 'building_id' }], viewpoints: { collection: scene.viewpoints, sampling: { directions: 36 } }, camera: { fov: 45, clip: { near: 1, far: 1500 } }, aggregation: { type: 'objects' }, tileSize: 96 },
    'objects of two layers, 200 looks': { layers: [{ ...city, objectIdProperty: 'building_id' }, street], viewpoints: { collection: points(eyes.filter((_, i) => i % 39 === 0)), sampling: { directions: 4 } }, aggregation: { type: 'objects' } },
    'windows of 30 buildings': { layers: [city, ground], viewpoints: { collection: { ...few, features: few.features.filter((_, i) => i % 10 === 0) }, strategy: { type: 'building-windows', floors: 3 } }, coordinateOrigin: scene.origin, aggregation: withSky },
    // Two that npm's 5.0.0 does not survive on an Apple M GPU.
    ...(heavy ? {
      'heavy objects, 4,000 looks': { layers: [{ ...city, objectIdProperty: 'building_id' }, street], viewpoints: { collection: points(eyes.slice(0, 1000)), sampling: { directions: 4 } }, aggregation: { type: 'objects' } },
      'heavy windows of 300 buildings': { layers: [city, ground], viewpoints: { collection: few, strategy: { type: 'building-windows', floors: 3 } }, coordinateOrigin: scene.origin, aggregation: withSky, tileSize: 32 },
    } : {}),
  };
}

const block = (x0, y0, x1, y1, properties) => ({ type: 'Feature', properties, geometry: { type: 'Polygon', coordinates: [[[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]]] } });
const collection = (...features) => ({ type: 'FeatureCollection', features });
/** A look from an eye along a bearing, in degrees clockwise from north. */
const look = (collectionIndex, eye, bearing, pitch = 0) => {
  const b = bearing * Math.PI / 180, p = pitch * Math.PI / 180;
  return { collectionIndex, eye, lookAt: [eye[0] + Math.sin(b) * Math.cos(p), eye[1] + Math.cos(b) * Math.cos(p), eye[2] + Math.sin(p)] };
};

window.probe = {
  /** The study's hand cases, and what the grammar asks to know which autk-compute it has. */
  async hand() {
    const out = {}, render = (params, build = 'next') => new window[build].AutkComputeEngine().renderPipeline({ coordinateOrigin: [0, 0], ...params });
    const withSky = { type: 'classes', includeBackground: true, backgroundLayerType: 'sky' };
    const eye = [0, 0, 500], wall = { id: 'wall', type: 'buildings', collection: collection(block(0, 50, 100, 60, { height: 1000 })) };
    const half = await render({ layers: [wall], viewpoints: { collection: points([eye, eye, eye, eye]), samples: [0, 90, 180, 270].map((b, i) => look(i, eye, b)) }, aggregation: withSky });
    out['half a view: 0.5 0.25 0 0'] = half.features.map((f) => f.properties.compute.render.classes.buildings);
    const three = await render({ layers: [wall], viewpoints: { collection: points([eye, eye, eye, eye]), samples: [...[-30, 0, 30].map((b, i) => look(i, eye, b)), ...[-30, 0, 30].map((b) => look(3, eye, b))] }, aggregation: withSky });
    out['three looks: 0.21875 0.5 0.609375, mean 0.4427'] = three.features.map((f) => f.properties.compute.render.classes.buildings);
    const low = { geometryIndex: 0, height: 30 }, high = { geometryIndex: 1, min_height: 30, height: 60 }, tower = block(-10, 40, 10, 60).geometry;
    const joined = collection({ type: 'Feature', properties: { building_id: 'way/1', parts: [low, high] }, geometry: { type: 'GeometryCollection', geometries: [tower, tower] } });
    const apart = collection({ type: 'Feature', properties: { building_id: 'low', height: 30 }, geometry: tower }, { type: 'Feature', properties: { building_id: 'high', min_height: 30, height: 60 }, geometry: tower });
    for (const [name, city] of Object.entries({ joined, apart })) {
      const seen = await render({ layers: [{ id: 'city', type: 'buildings', collection: city, objectIdProperty: 'building_id' }], viewpoints: { collection: points([[0, 0, 30]]), samples: [0, 90, 180, 270].map((b) => look(0, [0, 0, 30], b)) }, aggregation: { type: 'objects', coverage: 'tile-pixels' } });
      out['two blocks, ' + name + ': 0.25 of the looks, 0.046875 of the pixels in all'] = seen.features[0].properties.compute.render;
    }
    const classes = await render({
      layers: [{ id: 'b', type: 'buildings', countAs: 'building', collection: collection(block(-100, 50, 0, 60, { height: 1000 })) }, { id: 't', type: 'buildings', countAs: 'tree', collection: collection(block(0, 50, 100, 60, { height: 50 })) }],
      viewpoints: { collection: points([[0, 0, 50]]), samples: [look(0, [0, 0, 50], 0)] }, aggregation: withSky });
    out['classes: building 0.5, tree 0.25, sky 0.25'] = classes.features[0].properties.compute.render;
    const walls = { id: 'walls', type: 'buildings', collection: collection(block(-90, -250, -50, 250, { height: 150 }), block(50, -250, 90, 250, { height: 150 })) };
    for (const build of ['v5', 'next']) {
      const street = await render({ layers: [walls], viewpoints: { collection: points([[0, 0, 0], [0, 0, 50]]), sampling: { directions: 1, pitchDeg: 90 } }, aggregation: withSky }, build);
      out['street, ' + build + ': 0.34375 0.5'] = street.features.map((f) => f.properties.compute.render.classes.sky);
    }
    // All looks as those of one viewer without a place, in UTM: the same as with the origin given.
    const [ux, uy] = [583351.85, 4507366.25], far = { ...wall, collection: collection(block(ux, uy + 50, ux + 100, uy + 60, { height: 1000 })) }, one = { ...collection({ type: 'Feature', properties: {}, geometry: null }) };
    for (const coordinateOrigin of [undefined, [ux, uy]]) {
      const all = await render({ layers: [far], coordinateOrigin, viewpoints: { collection: one, samples: [-30, 0, 30].map((b) => look(0, [ux, uy, 500], b)) }, aggregation: withSky });
      out['one viewer without a place, origin ' + coordinateOrigin + ': 0.4427'] = all.features[0].properties.compute.render;
    }
    const asked = { layers: [{ id: 'a', type: 'buildings', countAs: 'x', collection: collection(block(0, 0, 1, 1, { height: 1 })) }], viewpoints: { collection: points([[0, 0, 0]]), samples: [] }, aggregation: { type: 'classes' } };
    out['asked, npm'] = (await render(asked, 'v5')).features[0].properties.compute.render;
    const own = navigator.gpu.requestAdapter;
    let asks = 0;
    navigator.gpu.requestAdapter = function (...a) { asks++; return own.apply(this, a); };
    out['asked, packed'] = { ...(await render(asked)).features[0].properties.compute.render, asks };
    for (const [name, viewpoints] of Object.entries({
      'beside sampling': { samples: [], sampling: {} }, 'another row': { samples: [look(1, eye, 0)] }, 'no height': { samples: [{ collectionIndex: 0, eye: [0, 0], lookAt: [0, 1] }] },
      'nowhere': { samples: [{ collectionIndex: 0, eye, lookAt: eye }] }, 'undefined beside it': { samples: [], sampling: undefined, strategy: undefined },
    })) out['refuses ' + name] = await render({ layers: [wall], viewpoints: { collection: points([eye]), ...viewpoints }, aggregation: withSky }).then(() => 'RAN', (error) => error.message);
    return out;
  },

  /** Every pass through both builds, compared as text. */
  async same({ only, builds = ['v5', 'next'], heavy = false, job } = {}) {
    const out = {};
    if (job) window.next.ComputeRender.prototype.samplesPerSubmission = () => job; // the build under test in small submissions
    for (const [name, params] of Object.entries(await passes(heavy))) {
      if (only && !name.includes(only)) continue;
      const texts = [], ms = [];
      let rows, looks;
      for (const build of builds) {
        const start = performance.now();
        let beat = start, frozen = 0;
        const heart = setInterval(() => { const now = performance.now(); frozen = Math.max(frozen, now - beat); beat = now; }, 20);
        const result = await new window[build].AutkComputeEngine().renderPipeline(params);
        clearInterval(heart);
        frozen = Math.max(frozen, performance.now() - beat);
        ms.push(Math.round(performance.now() - start), 'frozen ' + Math.round(frozen));
        rows = result.features.length;
        looks = result.features.reduce((sum, f) => sum + f.properties.compute.render.sampleCount, 0);
        texts.push(result.features.map((f) => JSON.stringify(f)));
      }
      const off = texts[0].filter((text, i) => text !== texts[1]?.[i]).length;
      out[name] = { rows, looks, off: texts[0].length === texts[1]?.length ? off : 'OTHER LENGTH', ms };
    }
    return { gpu: await gpu(), out };
  },

  /** The same look many times over in one batch of 5.0.0: does its place in the texture change what it counts? */
  async place({ copies = 16384, tileSize = 64, looks = 6, boxes = 60, build = 'v5' } = {}) {
    const collection = town(boxes), out = [];
    for (let k = 0; k < looks; k++) {
      const eye = [Math.sin(k * 2.1) * 90, Math.cos(k * 1.3) * 90, 95 + k * 3];
      const result = await new window[build].ComputeRender().run({
        layers: [{ id: 'town', type: 'buildings', collection }],
        viewpoints: { collection: points(Array.from({ length: copies }, () => eye)), sampling: { directions: 1, azimuthOffsetDeg: 17 + k * 61, pitchDeg: -25 + 3 * k } },
        coordinateOrigin: [0, 0], tileSize, aggregation: { type: 'classes', includeBackground: true, backgroundLayerType: 'sky' },
      });
      const pixels = result.features.map((f) => Math.round(f.properties.compute.render.classes.sky * tileSize ** 2));
      const seen = {};
      for (const p of pixels) seen[p] = (seen[p] ?? 0) + 1;
      const side = Math.ceil(Math.sqrt(copies));
      out.push({ look: k, first: pixels[0], seen, firstOther: pixels.findIndex((p) => p !== pixels[0]), otherAt: pixels.flatMap((p, i) => (p !== pixels[0] ? [[i % side, Math.floor(i / side)]] : [])).slice(0, 8) });
    }
    return { gpu: await gpu(), copies, tileSize, out };
  },

  /** Autark 5.0.0 on the recorded scene, all looks in one call and then in calls as small as #166's batches. */
  async batches({ looks = 4000, budget = 1e8, build = 'v5' } = {}) {
    const [scene, pieces] = await theScene();
    const [geometries] = autkCore.TriangulatorBuildings.buildMesh(scene.existing, scene.origin);
    const triangles = geometries.reduce((sum, g) => sum + (g.indices?.length ?? 0) / 3, 0);
    const [x, y] = scene.viewpoints.features[0].geometry.coordinates;
    const eyes = pieces.map((p) => p.geometry.coordinates[0]).filter((c) => Math.hypot(c[0] - x, c[1] - y) < 1500).slice(0, looks).map((c) => [c[0], c[1], 1.5]);
    const run = async (list) => (await new window[build].ComputeRender().run({
      layers: [{ id: 'city', type: 'buildings', collection: scene.existing }], coordinateOrigin: scene.origin,
      viewpoints: { collection: points(list), sampling: { directions: 1, pitchDeg: 90 } },
      aggregation: { type: 'classes', includeBackground: true, backgroundLayerType: 'sky' },
    })).features.map((f) => Math.round(f.properties.compute.render.classes.sky * 4096));
    const start = performance.now(), whole = await run(eyes), wholeMs = performance.now() - start;
    const batch = Math.max(1, Math.floor(budget / triangles)), parts = [];
    for (let i = 0; i < eyes.length; i += batch) parts.push(...await run(eyes.slice(i, i + batch)));
    const off = whole.map((p, i) => parts[i] - p).filter((d) => d);
    return { gpu: await gpu(), buildings: scene.existing.features.length, triangles, eyes: eyes.length, wholeMs, batch, rowsOff: off.length, by: [Math.min(...off, 0), Math.max(...off, 0)] };
  },
};
