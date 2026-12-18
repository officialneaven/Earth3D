// Run after node tools/scenery-check.mjs. Checks the actual bundled meshes
// without needing the source atlas or a WebGL browser.
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { marinePose, flights } from '../web/src/traffic.js';
import { movePacificRig } from '../web/src/scenery.js';
import { maps, R, F, O, inside, ratios } from './map-surfaces.mjs';
import { featureContains, llv } from '../web/src/geo.js';
import { sampleClosedRoute } from '../web/src/model-actors.js';
import { GLTFLoader } from '../web/vendor/GLTFLoader.js';
import * as T from '../web/vendor/three.module.js';

const glb = (data) => JSON.parse(data.subarray(20, 20 + data.readUInt32LE(12)));
const props = JSON.parse(readFileSync('web/data/models.json'));
const nature = JSON.parse(readFileSync('web/data/nature.json'));
const library = glb(readFileSync('web/assets/models/nature.glb'));
const ray = new T.Raycaster();
const types = new Set();
const reference = props.scaleReference;
const tree = reference.baseTree * reference.treeFactor;
assert(nature.length >= 2106);
for (const a of props.testActors) {
  if (a.ocean) {
    const length = a.scale * props.models[a.model].length;
    assert(Math.abs(length - (a.model === 'shark' ? .033 : .0105)) < 1e-6);
    continue;
  }
  assert(Math.abs(a.scale * props.models[a.model].height - tree * reference.animal) < 1e-6);
}
for (const row of nature) {
  const [name, iso, lat, lon, height, width] = row;
  const node = library.nodes.find((n) => n.name === name);
  types.add(name);
  const r = height * width * node.extras.radius;
  assert(inside(iso, lat, lon, (r * 180) / Math.PI), row.join(' '));
  if (/^(peak|ridge)$/.test(name)) assert(Math.abs(height - 2 * tree) < 1e-6);
  if (/^(oak|palm|spruce|pine|canopy|bush)/.test(name)) assert(Math.abs(lat) <= 64 && iso !== 'GRL');
  const u = llv(lat, lon);
  ray.set(u.clone().multiplyScalar(2), u.negate());
  for (const [level, map] of maps.entries()) {
    const target = map.by.get(iso);
    const hit = ray.intersectObject(target.mesh, false)[0];
    const ratio = row[7 + level];
    assert(hit && Math.abs(hit.point.length() - R * ratio) < 1e-6, 'miss ' + row.join(' '));
    assert(ratio * F > O);
  }
}
assert.equal(types.size, library.nodes.filter((n) => !n.name.endsWith('Lite')).length);
assert(props.landmarks.some((a) => a.model === 'pagoda' && a.iso === 'VNM'));
assert(props.landmarks.some((a) => a.model === 'giza' && a.iso === 'EGY'));
for (const iso of ['BRA', 'COD', 'IDN', 'CAN', 'RUS']) {
  assert(nature.filter((a) => a[1] === iso && /^(canopy|oak|pine|palm|spruce)/.test(a[0])).length >= 35, iso);
}
const islands = props.landmarks.filter((a) => a.model === 'island' || a.model === 'volcano');
assert.equal(islands.length, 3);
for (const a of islands)
  assert(
    Math.abs(a.scale * props.landmarkModels[a.model].height - tree * reference.mountain * reference.island) <
      1e-6,
  );
for (const [name, entry] of Object.entries(props.landmarkModels)) {
  const file = readFileSync('web/data/' + entry.file);
  assert.equal(file.length, entry.bytes);
  assert.equal(createHash('sha256').update(file).digest('hex'), entry.sha256);
  const json = glb(file);
  assert.equal(
    json.meshes
      .flatMap((m) => m.primitives)
      .reduce((n, p) => n + json.accessors[p.indices ?? p.attributes.POSITION].count / 3, 0),
    entry.triangles,
    name,
  );
}
const onLand = (lat, lon) => maps.some((map) => map.all.some(({ f }) => featureContains(f, lon, lat)));
const lanes = JSON.parse(readFileSync('web/data/lanes.json'));
assert.equal(flights.length, 20);
assert.equal(lanes.length, 150);
for (const lane of lanes) {
  const school = ['tuna', 'mackerel'].includes(lane[0]);
  for (let j = 0; j < (school ? 3 : 1); j++) {
    for (let i = 0; i < 90; i++) {
      const { lat, lon, yaw } = marinePose(lane, i / 90, j);
      assert(Number.isFinite(yaw) && !onLand(lat, lon), lane + ' at ' + lat + ',' + lon);
    }
  }
}
console.log(lanes.length, 'ocean routes and', flights.length, 'flight routes');
for (const a of props.landmarks) {
  assert(a.model !== 'windmill');
  if (a.site) {
    const [lat, lon] = a.site;
    assert(llv(lat, lon).distanceTo(llv(a.lat, a.lon)) < .0015, a.id);
    if (a.model === 'karst' && a.ocean) {
      assert(a.id === 'ha-long' && !onLand(a.lat, a.lon));
      continue;
    }
  }
  if (a.ocean) {
    assert(!onLand(a.lat, a.lon), a.id);
    const margin = a.model === 'cargo' ? 1.45 : 1.15;
    for (let i = 0; i < 36; i++) {
      assert(
        !onLand(a.lat + margin * Math.sin((i * Math.PI) / 18), a.lon + margin * Math.cos((i * Math.PI) / 18)),
        a.id,
      );
    }
  } else {
    assert(inside(a.iso, a.lat, a.lon, 0), a.id);
    assert(ratios(a.iso, a.lat, a.lon).every((r) => r * F > O));
  }
}
for (const spec of props.testActors) {
  for (let i = 0; i <= 240; i++) {
    const u = i / 240;
    const [start, end] = spec.route || [
      [spec.lat, spec.lon],
      [spec.lat, spec.lon],
    ];
    const { lat, lon, yaw } =
      spec.route?.length > 2
        ? sampleClosedRoute(spec.route, u)
        : { lat: start[0] + (end[0] - start[0]) * u, lon: start[1] + (end[1] - start[1]) * u };
    if (spec.ocean) {
      const length = props.models[spec.model].length * spec.scale * 180 / Math.PI;
      for (const k of [0, -.25, .25, -.55, .55]) {
        const y = lat - length * k * Math.cos(yaw);
        const x = lon + length * k * Math.sin(yaw) / Math.cos(lat * Math.PI / 180);
        assert(!onLand(y, x), spec.id + ' at ' + u);
      }
      continue;
    }
    assert(
      ratios(spec.iso, lat, lon).every((r) => r * F > O),
      spec.id + ' ' + u,
    );
  }
}
// Decode actual animation tracks without requiring a browser image decoder.
function loadRig(path) {
  const bytes = readFileSync(path);
  const json = glb(bytes);
  json.materials = json.materials.map(() => ({}));
  delete json.images;
  delete json.textures;
  json.buffers[0].uri =
    'data:application/octet-stream;base64,' + bytes.subarray(28 + bytes.readUInt32LE(12)).toString('base64');
  return new Promise((ok, fail) => new GLTFLoader().parse(JSON.stringify(json), '', ok, fail));
}

const species = new Set(props.testActors.filter(a => ['swim','roam'].includes(a.behavior)).map(a => a.model));
assert.equal(species.size, 6);
for (const id of species) {
  const entry = props.models[id];
  const { scene, animations } = await loadRig('web/data/' + entry.file);
  const mixer = new T.AnimationMixer(scene);
  function sample(time) {
    mixer.setTime(time);
    scene.updateMatrixWorld(true);
    const points = [];
    scene.traverse(m => {
      if (!m.isSkinnedMesh) return;
      for (let i = 0; i < m.geometry.attributes.position.count; i += 7) {
        points.push(m.boneTransform(i, new T.Vector3()).applyMatrix4(m.matrixWorld));
      }
    });
    assert(points.length > 0 && points.every(p => Number.isFinite(p.lengthSq())), id);
    return points;
  }
  for (const clip of animations) {
    mixer.clipAction(clip).play();
    const start = sample(0);
    const moving = sample(clip.duration * .37);
    assert(start.some((v,i) => v.distanceTo(moving[i]) > .001 * entry.height), id + ' frozen ' + clip.name);
    mixer.stopAllAction();
  }
}

// Exercise the original whale tracks, including dives.
const { scene, animations } = await loadRig('web/src/earth-cartoon.glb');
const mixer = new T.AnimationMixer(scene);
for (const clip of animations) mixer.clipAction(clip).play();
const v = new T.Vector3();
const tails = scene.children.filter((n) => n.name.startsWith('Armature'));
assert.equal(tails.length, 3);
movePacificRig(scene);
for (let i = 0; i < 50; i++) {
  mixer.setTime((i * animations[0].duration) / 50);
  scene.updateMatrixWorld(true);
  for (const tail of tails)
    tail.traverse((m) => {
      if (!m.isSkinnedMesh) return;
      for (let k = 0; k < m.geometry.attributes.position.count; k += 5) {
        m.boneTransform(k, v).applyMatrix4(m.matrixWorld);
        if (v.length() < O) continue;
        const lat = (Math.asin(v.y / v.length()) * 180) / Math.PI;
        const lon = (Math.atan2(-v.z, v.x) * 180) / Math.PI;
        assert(!onLand(lat, lon), m.name + ' ' + lat + ',' + lon);
      }
    });
}
console.log(
  'Checked',
  nature.length,
  'nature anchors,',
  types.size,
  'types,',
  props.testActors.length,
  'animal routes,',
  props.landmarks.length,
  'landmarks/ships and',
  tails.length,
  'whale rigs on',
  maps.length,
  'maps.',
);
