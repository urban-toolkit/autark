// Runs against installed artifacts, never workspace source aliases.
export async function checkPackages({ core, map, db, plot, compute, ui, umbrella }) {
  const assert = (condition, message) => { if (!condition) throw new Error(message); };
  const passed = [];
  const proj = '+proj=merc +lon_0=0 +k=1 +x_0=0 +y_0=0 +datum=WGS84 +units=m +no_defs';
  const wkt = 'PROJCS["WGS 84 / World Mercator",GEOGCS["WGS 84",DATUM["WGS_1984",SPHEROID["WGS 84",6378137,298.257223563]],PRIMEM["Greenwich",0],UNIT["degree",0.0174532925199433]],PROJECTION["Mercator_1SP"],PARAMETER["central_meridian",0],PARAMETER["scale_factor",1],PARAMETER["false_easting",0],PARAMETER["false_northing",0],UNIT["metre",1]]';
  core.registerCrs('AUTARK:PACKAGED', proj);
  const collection = { type: 'FeatureCollection', features: [{ type: 'Feature', properties: { x: 1, y: 2 },
    geometry: { type: 'Point', coordinates: [-74, 40.7] } }] };
  for (const crs of ['AUTARK:PACKAGED', proj, wkt]) {
    const projected = core.reprojectFeatureCollection(collection, 'EPSG:4326', crs);
    assert(projected.features[0].geometry.coordinates.every(Number.isFinite), `Invalid projection for ${crs}`);
  }
  passed.push('named-PROJ-WKT-transforms');
  if (map) {
    for (const crs of ['AUTARK:PACKAGED', proj, wkt]) {
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 256;
      canvas.style.width = canvas.style.height = '256px';
      document.body.append(canvas);
      const instance = new map.AutkMap(canvas, { crs, showUi: false });
      try {
        await instance.init();
        assert(instance.camera instanceof core.Camera, 'Map uses a private core Camera');
        instance.loadCollection('points', { collection, type: 'points', sourceCrs: 'EPSG:4326' });
        assert(instance.layerManager.layers.length === 1, 'Map did not ingest the custom-CRS collection');
      } finally {
        instance.destroy();
        canvas.remove();
      }
    }
    passed.push('map-custom-CRS-init-and-ingestion');
  }
  if (plot) {
    const host = document.createElement('div');
    document.body.append(host);
    const instance = new plot.AutkPlot(host, { type: 'scatterplot', collection, attributes: { axis: ['x', 'y'] } });
    try {
      assert(instance.events instanceof core.EventEmitter, 'Plot uses a private core EventEmitter');
      assert(host.querySelectorAll('.autkMark').length === 1, 'Plot did not render');
    } finally { instance.destroy(); host.remove(); }
    passed.push('plot-shared-core-and-render');
  }
  if (compute) {
    const original = core.Camera.buildViewProjection;
    let calls = 0;
    core.Camera.buildViewProjection = options => { calls++; return original(options); };
    try {
      compute.buildCameraMatrices([{ collectionIndex: 0, eye: [0, 0, 10], lookAt: [0, 0, 0] }], [0, 0], 90, 1, 100);
      assert(calls === 1, 'Compute uses a private core Camera');
    } finally { core.Camera.buildViewProjection = original; }
    const result = await new compute.ComputeGpgpu().run({ collection, variableMapping: { x: 'properties.x' }, wgslBody: 'return x * 2.0;', resultField: 'value' });
    assert(result.features[0].properties.compute.value === 2, 'Packaged compute shader failed');
    passed.push('compute-shared-core-and-dispatch');
  }
  if (db) {
    const instance = new db.AutkDb();
    try {
      await instance.init();
      for (const [index, crs] of [proj, wkt].entries()) {
        await instance.setWorkspace(`packaged_${index}`, { crs, precisionGrid: 0.01 });
        await instance.loadGeojson({ outputTableName: 'points', geojsonObject: collection, sourceCrs: 'EPSG:4326', layerType: 'points' });
        const output = await instance.getLayer('points');
        const expected = core.reprojectFeatureCollection(collection, 'EPSG:4326', 'AUTARK:PACKAGED');
        assert(output.features.length === 1, 'DB ingestion returned no features');
        const actual = output.features[0].geometry.coordinates;
        assert(actual.every((value, i) => Math.abs(value - expected.features[0].geometry.coordinates[i]) < 0.1), 'DB and core projections disagree');
      }
    } finally {
      // R5 tracks the missing public disposal API; release the actual test worker until it is fixed.
      await instance.conn?.close();
      await instance.db?.terminate();
    }
    passed.push('db-WASM-worker-and-PROJ-WKT-ingestion');
  }
  if (umbrella) {
    umbrella.core.registerCrs('AUTARK:UMBRELLA', proj);
    assert(core.isSupportedCrs('AUTARK:UMBRELLA'), 'Umbrella created another CRS registry');
    assert(umbrella.core.Camera === core.Camera, 'Umbrella duplicated core');
    assert(umbrella.map.AutkMap === map.AutkMap, 'Umbrella duplicated map');
    assert(umbrella.db.AutkDb === db.AutkDb, 'Umbrella duplicated DB');
    assert(umbrella.plot.AutkPlot === plot.AutkPlot, 'Umbrella duplicated plot');
    assert(umbrella.compute.ComputeGpgpu === compute.ComputeGpgpu, 'Umbrella duplicated compute');
    if (ui) assert(umbrella.ui.Latest === ui.Latest, 'Umbrella duplicated ui');
    passed.push('umbrella-identities');
  }
  return passed;
}
