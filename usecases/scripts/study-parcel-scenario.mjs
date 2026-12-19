// Geometry compatibility probe. This assumes a hypothetical footprint, height and site ID.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { createCoordinateTransform, DEFAULT_WORKSPACE_CRS } from '@urban-toolkit/autk-core';
import { runnerImport } from 'vite';

async function load(path) {
  const file = fileURLToPath(new URL('../src/' + path, import.meta.url));
  return (await runnerImport(file, { configFile: false })).module;
}
const { buildProposal } = await load('urbane/src/compute-impact.ts');
const { applyScenarioEdits } = await load('shadows/engine/scenarios.ts');
const { prepareShadowScene } = await load('shadows/engine/scene.ts');
const { MANHATTAN_SHADOW_CRS } = await load('shadows/config.ts');

const data = new URL('../public/data/urban-chronicles/MN17/shapes-0.json.gz', import.meta.url);
const { features } = JSON.parse(gunzipSync(readFileSync(data)));
const candidates = features.filter(
  ({ geometry }) =>
    geometry.type === 'Polygon' && geometry.coordinates.length === 1 && geometry.coordinates[0].length === 5,
);
assert(candidates.length > 0);
const project = createCoordinateTransform('EPSG:4326', DEFAULT_WORKSPACE_CRS);
const blocks = [
  { height: 12, width: 100, depth: 100 },
  { height: 18, width: 75, depth: 75 },
];
let triangles = 0;
for (const parcel of candidates) {
  const sourceId = 'study-' + parcel.properties.id;
  const footprint = parcel.geometry.coordinates[0];
  const site = {
    type: 'Feature',
    properties: { building_id: sourceId, height: 10 },
    geometry: { type: 'Polygon', coordinates: [footprint.map((p) => project([...p]))] },
  };
  const proposal = buildProposal(site, blocks);
  const added = applyScenarioEdits({ type: 'FeatureCollection', features: [] }, [
    { kind: 'add', footprint, sourceId, heightMeters: 30, blocks },
  ]);
  const [building] = added.features;
  assert.equal(building.properties.building_id, proposal.properties.building_id);
  assert.equal(building.properties.height, 30);
  assert.deepEqual(building.properties.parts, proposal.properties.parts);
  assert.deepEqual(building.geometry, proposal.geometry);
  const scene = prepareShadowScene(added, DEFAULT_WORKSPACE_CRS, MANHATTAN_SHADOW_CRS);
  assert.equal(scene.skippedBuildings, 0);
  assert(scene.triangles.length > 0 && scene.triangles.every((triangle) => triangle.sourceId === sourceId));
  triangles += scene.triangles.length;
}
console.log({ versions: features.length, tested: candidates.length, triangles });
