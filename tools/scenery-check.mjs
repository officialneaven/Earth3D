// Run from the repository root with node tools/scenery-check.mjs.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import * as T from '../web/vendor/three.module.js';
import { mapFeatures } from '../web/src/data.js';
import { simplifyTopology, featureContains, localFrame, llv } from '../web/src/geo.js';
import { palette } from '../web/src/palette.js';
import { forestPoints } from '../web/src/scenery.js';
import { habitats, createWildlife } from '../web/src/wildlife.js';
import { createFlight } from '../web/src/flight.js';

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
  for (const { iso, lon, lat } of forestPoints(mobile, tolerance === 0.035 ? 220 : 380)) {
    assert(featureContains(features.get(iso), lon, lat), iso + ' tree on full map');
  }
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
const trees = forestPoints(features, 380);
assert.equal(trees.length, 380);
for (const { iso, lat, lon, scale } of trees) {
  assert(Math.abs(lat) < 64 && !['GRL', 'ATA'].includes(iso));
  const f = features.get(iso);
  assert(featureContains(f, lon, lat));
  for (let i = 0; i < 8; i++) {
    const a = (i * Math.PI) / 4,
      d = scale * 0.83;
    assert(
      featureContains(
        f,
        lon + (d * Math.cos(a)) / Math.cos((lat * Math.PI) / 180),
        lat + d * Math.sin(a),
      ),
    );
  }
}
for (const color of palette) {
  const hue = parseFloat(color.slice(4));
  assert(hue < 165 || hue > 260, color);
}
const group = new T.Group();
const tick = createWildlife(group, features, true);
tick(0, 1.0055, null);
const snapshot = () => group.children.map((m) => Array.from(m.instanceMatrix.array));
const first = snapshot();
tick(1, 1.0055, null);
assert.notDeepEqual(snapshot(), first);
for (const batch of snapshot()) assert(batch.every(Number.isFinite));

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
  'habitats,',
  trees.length,
  'trees, animation, flight paths, palette and CSS scales.',
);
