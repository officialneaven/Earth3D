// Run after prepare-regions.py. Retain real coordinates separately when a
// border or coastline has moved in the simplified country meshes.
import fs from 'node:fs';
import assert from 'node:assert/strict';
import { inside, ratios, maps, F, O } from './map-surfaces.mjs';
import { featureContains, llv } from '../web/src/geo.js';
import { sampleClosedRoute } from '../web/src/model-actors.js';

import sharp from 'sharp';
const masks = await Promise.all(
  [2048, 4096].map(async (w) => [
    w,
    await sharp('web/src/textures/inland-' + w + '.png')
      .greyscale()
      .raw()
      .toBuffer(),
  ]),
);
function coverage(lat, lon) {
  let max = 0;
  for (const [w, mask] of masks) {
    const u = ((lon + 180) * w) / 360 - 0.5,
      v = ((90 - lat) * w) / 360 - 0.5;
    const x = Math.floor(u),
      y = Math.floor(v),
      f = u - x,
      h = v - y,
      k = y * w + x;
    max = Math.max(
      max,
      (1 - h) * ((1 - f) * mask[k] + f * mask[k + 1]) + h * ((1 - f) * mask[k + w] + f * mask[k + w + 1]),
    );
  }
  return max;
}

const file = 'web/data/models.json';
const m = JSON.parse(fs.readFileSync(file));
const ref = m.scaleReference;
const size = ref.baseTree * ref.treeFactor * ref.animal;
const deg = Math.PI / 180;
const round = (x) => +x.toFixed(6);
const water = (lat, lon) => maps.every((map) => !map.all.some(({ f }) => featureContains(f, lon, lat)));
const regions = [
  // ID, model, territory, latitude, longitude, height, width factor, yaw
  ['mu-cang-chai', 'rice', 'VNM', 21.851, 104.09, 0.0088, 0.83, 3.36],
  ['moc-chau', 'tea', 'VNM', 20.86, 104.64, 0.0077, 0.78, 2.88],
  ['ban-gioc', 'falls', 'VNM', 22.85543, 106.72282, 0.014, 0.99, 3.38],
  ['trang-an', 'karst', 'VNM', 20.256667, 105.896389, 0.014, 0.67, -0.42],
  ['ha-long', 'karst', 'VNM', 20.832778, 107.161111, 0.016, 0.78, 0.3, true],
  ['victoria', 'falls', 'ZWE', -17.92453, 25.85539, 0.022, 1.4, 3.52],
  ['iguazu', 'falls', 'BRA', -25.695, -54.436, 0.022, 1.6, 2.83],
  ['yuanyang', 'rice', 'CHN', 23.09, 102.75, 0.01, 0.85, 2.95],
  ['banaue', 'rice', 'PHL', 16.92, 121.06, 0.009, 0.72, 3.52],
  ['munnar', 'tea', 'IND', 10.09, 77.06, 0.009, 0.85, 3.35],
  ['guilin', 'karst', 'CHN', 25.27, 110.29, 0.023, 1, 0.6],
];
const routes = [
  // Smooth loops in regional habitats. The marine routes stay in water
  // across the full curve, even when small islands have been simplified.
  ['alpaca', 'PER', -14.24, -70.62, 0.6806, 0.4],
  ['alpaca', 'BOL', -18.26, -67.89, 0.504, 0.2736],
  ['horse', 'MNG', 47.26, 106.1, 1.55, 0.78],
  ['deer', 'USA', 45.07, -109.3, 0.679, 0.4032],
  ['deer', 'POL', 51.85, 19.95, 0.646, 0.36],
  ['wolf', 'CAN', 57.02, -113.17, 0.7403, 0.41],
  ['wolf', 'RUS', 58.92, 88.79, 1.3002, 0.783],
  ['clownfish', null, 12.05, 110.12, 0.34, 0.19],
  ['clownfish', null, -16.95, 146.67, 0.34, 0.22],
  ['clownfish', null, 5.75, 97.19, 0.33, 0.21],
  ['shark', null, 15.23, 114.7, 2.55, 1.38],
  ['shark', null, -22.6, 157, 3.25, 1.85],
  ['shark', null, -28.3, 44.7, 3.2, 1.7],
];
const species = new Set(routes.map((r) => r[0]));
m.testActors = m.testActors.filter((a) => !species.has(a.model));
m.landmarks = m.landmarks.filter((a) => !regions.some((r) => r[0] === a.id));
for (const [id, model, iso, y, x, scale, width, yaw, ocean] of regions) {
  let point;
  // Prefer the true site. If the river falls on a shared border, use the
  // closest bank common to all meshes, keeping the cascade over the river.
  for (let r = 0; r <= 0.12 && !point; r += 0.002) {
    for (let j = 0; j < 72; j++) {
      const lat = round(y + r * Math.cos((j * Math.PI) / 36));
      const lon = round(x + (r * Math.sin((j * Math.PI) / 36)) / Math.cos(y * deg));
      if (
        ocean ? water(lat, lon) : inside(iso, lat, lon, 0) && ratios(iso, lat, lon).every((h) => h * F > O)
      ) {
        point = { lat, lon };
        break;
      }
    }
  }
  assert(point, id);
  const depth = round(scale * (model === 'falls' ? 0.065 : 0.095));
  m.landmarks.push({
    id,
    model,
    iso,
    ...point,
    site: [y, x],
    scale,
    width,
    yaw,
    depth,
    ...(ocean ? { ocean: true } : {}),
  });
  console.log(id, point);
}
for (const [i, [model, iso, lat, lon, a, b]] of routes.entries()) {
  const entry = m.models[model];
  const route = Array.from({ length: 8 }, (_, j) => [
    round(lat + b * Math.sin((j * Math.PI) / 4)),
    round(lon + (a * Math.cos((j * Math.PI) / 4)) / Math.cos(lat * deg)),
  ]);
  const id = model + '-' + (iso?.toLowerCase() ?? i);
  const ocean = !iso;
  const length = model === 'clownfish' ? 0.0105 : 0.033;
  for (let j = 0; j < 240; j++) {
    const p = sampleClosedRoute(route, j / 240);
    assert(
      ocean
        ? [0, -0.25, 0.25, -0.55, 0.55].every((k) => {
            const d = (k * length) / deg;
            return water(p.lat - d * Math.cos(p.yaw), p.lon + (d * Math.sin(p.yaw)) / Math.cos(p.lat * deg));
          })
        : coverage(p.lat, p.lon) < 32 &&
            inside(iso, p.lat, p.lon, 0.4) &&
            ratios(iso, p.lat, p.lon).every((h) => h * F > O),
      id + ' ' + JSON.stringify(p),
    );
  }
  m.testActors.push({
    id,
    model,
    iso,
    lat,
    lon,
    route,
    behavior: ocean ? 'swim' : 'roam',
    reducedPhase: 1.5,
    scale: +(ocean ? length / entry.length : size / entry.height).toFixed(9),
    phaseOffset: round(i * 2.37),
    ...(ocean
      ? { ocean: true, period: model === 'clownfish' ? 6 : 15 }
      : { clipTimeScale: { walk: 0.84, run: 0.75 } }),
  });
}
// Leave a gap between the Hanoi icon and the karst of Trang An.
Object.assign(
  m.landmarks.find((p) => p.id === 'pagoda-vnm'),
  { scale: 0.018, width: 0.84, depth: 0.000936 },
);
fs.writeFileSync(file, JSON.stringify(m, null, 2) + '\n');

// Reserve space for the new scenery without re-randomising the existing
// world atlas. Allow foliage around the edges of paths but no tree trunks.
const naturePath = 'web/data/nature.json';
const nature = JSON.parse(fs.readFileSync(naturePath));
const raw = fs.readFileSync('web/assets/models/nature.glb');
const trees = JSON.parse(raw.subarray(20, 20 + raw.readUInt32LE(12)));
const radii = new Map(trees.nodes.map((n) => [n.name, n.extras.radius]));
const reserved = m.landmarks
  .filter((p) => p.site)
  .map((p) => ({
    point: llv(p.lat, p.lon),
    radius: (p.model === 'falls' ? 0.75 : 0.84) * m.landmarkModels[p.model].radius * p.scale * p.width,
  }));
for (const spec of m.testActors.filter((s) => s.behavior === 'roam')) {
  for (let j = 0; j < 40; j++) {
    const p = sampleClosedRoute(spec.route, j / 40);
    reserved.push({ point: llv(p.lat, p.lon), radius: 0.006 });
  }
}
const kept = nature.filter((row) => {
  const [model, , lat, lon, h, w] = row;
  if (row[10] === 'hoang-lien-son') return true;
  const pt = llv(lat, lon);
  const footprint = radii.get(model) * h * w;
  let room = Infinity;
  for (const r of reserved) room = Math.min(room, r.point.distanceTo(pt) - r.radius);
  const allowance = /^(pine|canopy|spruce|oak|palm)/.test(model) ? 0.55 : 0.85;
  const factor = room / (allowance * footprint);
  if (factor < 0.56) return false;
  if (factor < 1) row[5] = round(w * factor);
  return true;
});
console.log('Cleared', nature.length - kept.length, 'overlaps');
fs.writeFileSync(naturePath, '[\n' + kept.map((row) => JSON.stringify(row)).join(',\n') + '\n]\n');
