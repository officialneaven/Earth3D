// Run from the repository root with node tools/scenery-check.mjs.
import assert from 'node:assert/strict';
import { readFileSync, statSync } from 'node:fs';
import { createHash } from 'node:crypto';
import vm from 'node:vm';
import * as T from '../web/vendor/three.module.js';
import { mapFeatures } from '../web/src/data.js';
import { simplifyTopology, featureContains, localFrame, llv } from '../web/src/geo.js';
import { palette } from '../web/src/palette.js';
import { habitats } from '../web/src/wildlife.js';
import { createFlight } from '../web/src/flight.js';
import {
  regionalPose, patrolPose, owlPose, catPose, sampleClosedRoute, lodForPixelSize,
  PATROL_PERIOD, OWL_PERIOD, CAT_PERIOD, FLIGHT_ALTITUDE,
} from '../web/src/model-actors.js';

const scope = {};
vm.runInNewContext(readFileSync('web/vendor/topojson-client.min.js', 'utf8'), scope);
globalThis.topojson = scope.topojson;
const topo = JSON.parse(readFileSync('web/data/countries-50m.json'));
const meta = JSON.parse(readFileSync('web/data/countries.json'));
const codes = new Map(meta.map((m) => [m.cca3 === 'KOS' ? 'XK' : m.ccn3, m.cca3]));
const features = new Map();
for (const f of mapFeatures(topo)) {
  if (f.id && codes.has(f.id)) features.set(codes.get(f.id), f);
}
for (const tolerance of [0.018, 0.035]) {
  const mobile = new Map();
  for (const f of mapFeatures(simplifyTopology(topo, tolerance))) {
    if (f.id && codes.has(f.id)) mobile.set(codes.get(f.id), f);
  }
  assert.equal(mobile.size, features.size);
  for (const [iso, [kind, lat, lon]] of Object.entries(habitats))
    assert(featureContains(mobile.get(iso), lon, lat), kind + ' ' + tolerance);
}
for (const [iso, [kind, lat, lon]] of Object.entries(habitats)) {
  assert(featureContains(features.get(iso), lon, lat), iso + ' ' + kind);
  const q = localFrame(lat, lon);
  assert(
    llv(lat, lon)
      .applyQuaternion(q.invert())
      .distanceTo(new T.Vector3(0, 0, 1)) < 1e-8,
  );
  if (kind === 'giza') assert.equal(iso, 'EGY');
}
assert(featureContains(features.get('AUS'), 137, -26));
assert(featureContains(features.get('ATA'), 40, -75));
assert(!featureContains(features.get('NGA'), 31.1342, 29.9792));
const dateLine = {
  geometry: {
    type: 'Polygon',
    coordinates: [
      [
        [178, 1],
        [-178, 1],
        [-178, 6],
        [178, 6],
        [178, 1],
      ],
      [
        [179, 2],
        [-179, 2],
        [-179, 4],
        [179, 4],
        [179, 2],
      ],
    ],
  },
};
assert(featureContains(dateLine, -179, 5));
assert(!featureContains(dateLine, -179.4, 3));
assert(!featureContains(dateLine, 0, 3));
assert(featureContains(dateLine, -178.5, 3, 0.25, 0.25));
assert(!featureContains(dateLine, -178.5, 3, 0.6, 0.25));
// --- Deployed scenery model: earth-cartoon.glb plus skinned GLB animals ---
const cartoonPath = 'web/src/earth-cartoon.glb';
const cartoon = readFileSync(cartoonPath);
assert.equal(statSync(cartoonPath).size, 4270892);
assert.equal(createHash('sha256').update(cartoon).digest('hex'), '479b3ccd2a5627f6b7d683bc0822ea14c1d93d15d7fc79e8d4866a8c4d8ac5ad');
assert.equal(cartoon.toString('ascii', 0, 4), 'glTF');
const cartoonJsonLength = cartoon.readUInt32LE(12);
const cartoonJson = JSON.parse(cartoon.toString('utf8', 20, 20 + cartoonJsonLength));
const cartoonNodes = cartoonJson.nodes.map((node) => node.name || '');
for (const name of ['Oceano', 'tierra']) assert(cartoonNodes.includes(name), 'earth-cartoon missing ' + name);
assert(cartoonNodes.some((name) => /^arbol/i.test(name)), 'earth-cartoon missing arbol trees');
assert((cartoonJson.animations || []).length >= 2, 'earth-cartoon animations');
const scenerySource = readFileSync('web/src/scenery.js', 'utf8');
assert(scenerySource.includes("new URL('./earth-cartoon.glb', import.meta.url)"), 'scenery must load earth-cartoon.glb');
assert(!scenerySource.includes('trees.glb'), 'trees.glb must not load');
assert(!scenerySource.includes('createWildlife'), 'primitive wildlife must not render');
assert(scenerySource.includes('createModelActors'), '3D animal actors must be attached');
assert(!scenerySource.includes('h.scale.setScalar'), 'static props must stay anchored on zoom');
assert(scenerySource.includes('userData.orbit'), 'floating props must hide on close zoom');
for (const color of palette) {
  const hue = parseFloat(color.slice(4));
  assert(hue < 165 || hue > 260, color);
}

const world = new T.Group(),
  camera = new T.PerspectiveCamera();
camera.position.z = 4;
const flight = createFlight(world, camera);
for (const lon of [0.1, 32, 179.999, 180, -151]) {
  assert(flight.start({ lat: 0, lon: 0 }, { lat: 0, lon }, 'arrived'));
  const route = flight.current;
  const point = new T.Vector3();
  let arrival;
  for (let i = 0; i <= 100; i++) {
    route.sample(point, i / 100);
    assert(point.length() > 1.01);
    arrival = flight.update(route.duration / 100);
    assert(camera.position.z > 1.3 && Number.isFinite(world.quaternion.w));
    if (arrival) break;
  }
  assert.equal(arrival, 'arrived');
  assert(route.sample(point, 1).normalize().distanceTo(llv(0, lon)) < 1e-8);
  assert.equal(flight.current, null);
  assert.equal(world.children[0].children.length, 1);
}
// --- Stage 1 and 2: three animal GLBs, LOD choice, clips and routes ---
const manifest = JSON.parse(readFileSync('web/data/models.json', 'utf8'));
const jointCounts = { fox: 19, owl: 13, cat: 19, buffalo: 26, elephant: 60,
  alpaca: 46, horse: 50, wolf: 51, deer: 46, clownfish: 6, shark: 20 };
const mapLayers = [features];
for (const tolerance of [0.018, 0.035]) {
  const reduced = new Map();
  for (const f of mapFeatures(simplifyTopology(topo, tolerance))) {
    if (f.id && codes.has(f.id)) reduced.set(codes.get(f.id), f);
  }
  mapLayers.push(reduced);
}
assert.deepEqual(new Set(Object.keys(manifest.models)), new Set(Object.keys(jointCounts)));
for (const [id, entry] of Object.entries(manifest.models)) {
  const filePath = 'web/' + entry.file.replace(/^\.\.\//, '');
  assert(filePath.startsWith('web/assets/models/animals/'));
  if (!entry.singleLod) assert.equal(filePath, 'web/assets/models/animals/' + entry.source.name);
  const bytes = readFileSync(filePath);
  assert.equal(statSync(filePath).size, entry.bytes);
  assert.equal(createHash('sha256').update(bytes).digest('hex'), entry.sha256);
  assert.equal(bytes.toString('ascii', 0, 4), 'glTF');
  const jsonLength = bytes.readUInt32LE(12);
  const json = JSON.parse(bytes.toString('utf8', 20, 20 + jsonLength));
  assert.equal(json.images?.length || 0, entry.singleLod ? Number(id === 'elephant' || id === 'shark') : 2);
  for (const image of json.images || []) {
    assert(!image.uri && image.bufferView != null, 'embedded texture');
    const view = json.bufferViews[image.bufferView];
    if (entry.singleLod) continue;
    const png = bytes.subarray(28 + jsonLength + (view.byteOffset || 0), 28 + jsonLength + (view.byteOffset || 0) + view.byteLength);
    assert.equal(png.toString('ascii', 1, 4), 'PNG');
    const limit = Math.max(entry.textures.color, entry.textures.orm);
    assert(png.readUInt32BE(16) <= limit && png.readUInt32BE(20) <= limit, id + ' texture too large');
  }
  assert.deepEqual(json.extensionsUsed || [], []);
  const clipNames = new Set(json.animations.map((animation) => animation.name));
  for (const name of Object.values(entry.clips)) assert(clipNames.has(name), id + ' missing clip ' + name);
  if (!entry.singleLod) for (const name of ['attack', 'hit', 'death']) assert(clipNames.has(name), id + ' missing ' + name);
  for (const [key, expected] of Object.entries(entry.triangles)) {
    if (entry.singleLod) {
      const faces = json.meshes.flatMap(m => m.primitives)
        .reduce((n,p) => n + json.accessors[p.indices ?? p.attributes.POSITION].count / 3, 0);
      assert.equal(faces, expected);
      continue;
    }
    const mesh = json.meshes.find((item) => item.name === entry.lodMeshes[key]);
    assert(mesh, entry.lodMeshes[key]);
    const primitive = mesh.primitives[0];
    assert.equal(json.accessors[primitive.indices].count / 3, expected);
  }
  assert.equal(json.skins[0].joints.length, jointCounts[id]);
}
assert.equal(manifest.testActors.length, 18);
assert.deepEqual(new Set(manifest.testActors.map((spec) => spec.model)), new Set(Object.keys(jointCounts)));
for (const spec of manifest.testActors) {
  const entry = manifest.models[spec.model];
  const full = features.get(spec.iso);
  assert(entry && (spec.ocean || full), spec.id);
  const regional = ['roam', 'swim'].includes(spec.behavior);
  if (regional) {
    const period = spec.period || 16;
    const clips = new Set();
    for (let i = 0; i < 160; i++) {
      const pose = regionalPose(spec, period * i / 160);
      assert(pose.u >= 0 && pose.u < 1);
      assert(entry.clips[pose.clip], spec.id);
      clips.add(pose.clip);
    }
    assert.equal(clips.size, spec.ocean ? Object.keys(entry.clips).length : 3);
    assert.deepEqual(regionalPose(spec, 0), regionalPose(spec, period));
  }
  const closed = regional || spec.behavior === 'flight' || spec.behavior === 'poses';
  const samples = [];
  if (closed) {
    for (let i = 0; i <= 120; i++) samples.push(sampleClosedRoute(spec.route, i / 120));
    const first = sampleClosedRoute(spec.route, 0), last = sampleClosedRoute(spec.route, 1);
    assert(Math.abs(first.lat - last.lat) < 1e-9 && Math.abs(first.lon - last.lon) < 1e-9, spec.id + ' loop is open');
    assert(Math.abs(first.yaw - last.yaw) < 1e-9 || Math.abs(Math.abs(first.yaw - last.yaw) - Math.PI * 2) < 1e-9, spec.id + ' heading jumps at loop end');
  } else {
    const [start, end] = spec.route || [[spec.lat,spec.lon],[spec.lat,spec.lon]];
    for (let i = 0; i <= 20; i++) {
      const u = i / 20;
      samples.push({ lat: start[0] + (end[0] - start[0]) * u, lon: start[1] + (end[1] - start[1]) * u });
    }
  }
  // The centre, every route vertex and the full route keep a 0.4° margin on all 3 maps.
  for (const { lat, lon } of [{ lat: spec.lat, lon: spec.lon }, ...(spec.route || []).map(([lat, lon]) => ({ lat, lon })), ...samples]) {
    for (const map of mapLayers) {
      assert(
        spec.ocean ? ![...map.values()].some(f => featureContains(f, lon, lat)) :
        featureContains(map.get(spec.iso), lon, lat, 0.4 / Math.cos((lat * Math.PI) / 180), 0.4),
        spec.id + ' outside ' + spec.iso + ' with margin at ' + lat.toFixed(3) + ',' + lon.toFixed(3),
      );
    }
  }
  assert(Number.isFinite(spec.reducedPhase), spec.id + ' reducedPhase');
}
const near = (a, b, eps = 1e-9) => Math.abs(a - b) < eps;
assert.equal(PATROL_PERIOD, 10);
assert.equal(patrolPose(0).clip, 'idle');
assert.equal(patrolPose(2).clip, 'walk');
assert.equal(patrolPose(2).u, 0);
assert.equal(patrolPose(5.9).clip, 'walk');
assert.equal(patrolPose(6.5).clip, 'idle');
assert.equal(patrolPose(7).clip, 'run');
assert.equal(patrolPose(7).u, 1);
assert.equal(patrolPose(10).u, 0);
assert.equal(patrolPose(10).yaw, Math.PI);
assert.equal(OWL_PERIOD, 10);
assert.equal(owlPose(0).clip, 'idle');
assert.equal(owlPose(1.9).altitude, 0);
assert.equal(owlPose(2).clip, 'fly');
assert.equal(owlPose(2).u, 0);
assert(near(owlPose(2).altitude, 0));
assert(near(owlPose(3).altitude, FLIGHT_ALTITUDE));
assert(near(owlPose(7.9).altitude, FLIGHT_ALTITUDE));
assert(owlPose(8.5).altitude > 0 && owlPose(8.5).altitude < FLIGHT_ALTITUDE);
assert.equal(owlPose(9).clip, 'idle');
assert.equal(owlPose(9).altitude, 0);
assert.deepEqual(owlPose(10), owlPose(0));
assert.equal(CAT_PERIOD, 10);
assert.equal(catPose(0).clip, 'walk');
assert(near(catPose(1.5).u, 0.5));
assert.equal(catPose(3).clip, 'idle');
assert.equal(catPose(5).clip, 'sit');
assert.equal(catPose(7).clip, 'idleAlt');
for (let p = 3; p < 10; p += 0.1) assert.equal(catPose(p).u, 0, 'cat moves after the walk');
assert(near(catPose(6.5 + 3.5 / 4).yawOffset, 0.5, 1e-6));
assert(near(catPose(6.5 + (3.5 * 3) / 4).yawOffset, -0.5, 1e-6));
assert(near(catPose(10).yawOffset, 0));
assert.equal(catPose(10).clip, 'walk');
assert.equal(catPose(manifest.testActors.find((s) => s.id === 'cat-tur').reducedPhase).clip, 'sit');
assert.equal(owlPose(manifest.testActors.find((s) => s.id === 'owl-swe').reducedPhase).clip, 'idle');
assert.equal(patrolPose(manifest.testActors.find((s) => s.id === 'fox-fin').reducedPhase).clip, 'idle');
assert.equal(lodForPixelSize(20, 0), 1);
assert.equal(lodForPixelSize(44, 0), 0);
assert.equal(lodForPixelSize(44, 1), 1);
assert.equal(lodForPixelSize(60, 1), 0);
const css = readFileSync('web/src/styles.css', 'utf8');
for (const property of [
  'padding',
  'margin',
  'font-size',
  'font-weight',
  'gap',
  'border-radius',
  'box-shadow',
]) {
  const refs = new Set();
  for (const match of css.matchAll(
    new RegExp('(?:^|[;{])\\s*' + property + '(?:-[a-z]+)?\\s*:([^;}]+)', 'gm'),
  )) {
    for (const ref of match[1].matchAll(/var\((--[\w-]+)/g)) refs.add(ref[1]);
    if (['padding', 'margin', 'font-size', 'font-weight', 'gap'].includes(property))
      assert(!/\d+(px|rem|em|%)/.test(match[1]), match[0]);
  }
  assert(refs.size > 0 && refs.size <= 5, property + ' ' + [...refs].join(' '));
}
console.log(
  'Passed',
  Object.keys(habitats).length,
  'habitats, earth-cartoon scenery, GLB animals, animation, flight paths, palette and CSS scales.',
);
