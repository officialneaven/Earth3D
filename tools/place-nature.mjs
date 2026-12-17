// Input is the local atlas export. Emit only compact, validated habitat and
// terrain samples. Coordinates are never randomly scattered around a centroid.
import * as T from '../web/vendor/three.module.js';
import { inside, ratios, maps, R } from './map-surfaces.mjs';
import fs from 'node:fs';
import { llv } from '../web/src/geo.js';
const read = (p) => JSON.parse(fs.readFileSync(p));
const atlas = read(process.argv[2] || '../Earth3D_Geography_2026-12-17/docs/geography/earth.json');
const manifest = read('web/data/models.json');
const raw = fs.readFileSync('web/assets/models/nature.glb');
const glb = JSON.parse(raw.subarray(20, 20 + raw.readUInt32LE(12)));
const radii = Object.fromEntries(glb.nodes.map((n) => [n.name, n.extras.radius]));
const deg = Math.PI / 180;
const reserved = [];
const scale = manifest.scaleReference;
const tree = scale.baseTree * scale.treeFactor;
const treeType = /^(palm|oak|spruce|pine|canopy)/;
for (const a of [...manifest.testActors, ...manifest.landmarks]) {
  for (const [lat, lon] of [[a.lat, a.lon], ...(a.route || [])]) {
    reserved.push({
      p: llv(lat, lon),
      r: ['island', 'volcano'].includes(a.model)
        ? 0.13
        : a.model === 'elephant'
          ? 0.032
          : a.model === 'giza'
            ? 0.034
            : a.model === 'pagoda'
              ? 0.014
              : a.model === 'buffalo'
                ? 0.017
                : 0.021,
    });
  }
}
let seed = 213;
const rand = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
const pick = (list) => list[Math.floor(rand() * list.length)];
const rows = [];

function add(site, name, target, width = 1) {
  const { iso, lat, lon, buffer, surfaceRatio } = site;
  const p = llv(lat, lon);
  if (treeType.test(name)) {
    target = Math.min(tree * 1.36, target);
    if (site.dense) width *= 0.87;
  }
  const r = radii[name] * width;
  let room = 0.95 * buffer * deg;
  for (const other of reserved) room = Math.min(room, p.distanceTo(other.p) - other.r - 0.001);
  let size = Math.floor(Math.min(target, room / r) * 100000) / 100000;
  if (size < Math.min(site.iso === 'VNM' ? 0.005 : 0.009, target * 0.55)) return;
  if (!inside(iso, lat, lon, (r * size) / deg)) return;
  if (/^(peak|ridge)$/.test(name)) {
    if (size * width < 0.017) return;
    width = Math.min(0.96, (size * width) / (scale.mountain * tree));
    size = scale.mountain * tree;
  } else if (treeType.test(name)) {
    // Preserve the verified canopy footprint while varying trunk height.
    const raised = Math.min(tree * 1.36, Math.max(tree * 0.75, size * 1.25));
    width *= size / raised;
    size = raised;
  }
  width = Math.floor(width * 10000) / 10000;
  size = +size.toFixed(6);
  reserved.push({ p, r: radii[name] * width * size });
  rows.push([name, iso, lat, lon, size, width, +(rand() * 6.283).toFixed(3), ...surfaceRatio, site.id]);
}
const sites = read('_atlas/forests.json');
function qualify(site) {
  const { iso, lat, lon } = site;
  const buffer = [2, 1.5, 1, 0.75, 0.5, 0.3, 0.24, 0.18].find((b) => inside(iso, lat, lon, b));
  if (!buffer) return [];
  const surfaceRatio = ratios(iso, lat, lon).map((r) => +r.toFixed(8));
  if (!surfaceRatio.every(Boolean)) return [];
  return [{ ...site, buffer, surfaceRatio }];
}
const forest = sites.filter((s) => !s.extra).flatMap(qualify);
// Specific regions in Vietnam. Protect them from the coarser global pass.
for (const [id, lat, lon, model, width, height] of [
  ['hoang-lien-son', 22.3033, 103.775, 'granite', 0.5, 0.014],
  ['da-lat', 11.94, 108.44, 'spruce', 0.75, 0.031],
  ['mekong', 10.15, 105.5, 'palmFan', 0.52, 0.024],
  ['u-minh', 9.49, 105.16, 'palm', 0.56, 0.022],
  ['truong-son', 16.0, 107.68, 'granite', 0.55, 0.013],
  ['cat-tien', 11.4706, 107.32389, 'canopy', 0.68, 0.026],
  ['pu-mat', 19.25, 104.9, 'canopyWide', 0.7, 0.027],
]) {
  const iso = 'VNM';
  const buffer = [1.5, 1, 0.75, 0.55, 0.4, 0.3, 0.23, 0.18, 0.12].find((d) => inside(iso, lat, lon, d));
  const surfaceRatio = ratios(iso, lat, lon).map((r) => +r.toFixed(8));
  if (buffer && surfaceRatio.every(Boolean))
    add({ iso, lat, lon, buffer, surfaceRatio, id }, model, height, width);
}
const choices = atlas.rows
  .filter(
    (r) =>
      r.poly === '111' &&
      r.mesh === '111' &&
      !r.wet &&
      r.land10 &&
      r.buffer >= 0.1 &&
      Math.abs(r.lat) < 73 &&
      ['HABITAT', 'AREA'].includes(r.mode),
  )
  .map((r) => ({ ...r, order: rand() }))
  .sort((a, b) => a.order - b.order);
for (const s of choices.filter((r) => r.type === 'range')) {
  const { lat, lon } = s;
  const alpine =
    (lat > 26 && lat < 45 && lon > 65 && lon < 106) ||
    (lon < -99 && lat > 36) ||
    (lat < -8 && lon < -65 && lon > -83) ||
    (lat > 44 && lat < 48 && lon > 5 && lon < 16) ||
    /Kilimanjaro|Kavkaz|Caucasus|Himalaya|Alps/i.test(s.name);
  add(
    s,
    alpine ? 'peak' : 'ridge',
    alpine ? 0.055 + rand() * 0.015 : 0.028 + rand() * 0.024,
    alpine ? 0.64 : 1.05,
  );
}
function plant(s) {
  const { lat, lon, biome, iso } = s;
  if (Math.abs(lat) > 64 || ['ATA', 'GRL', 'ISL', 'SJM'].includes(iso) || biome === 11) return;
  const height = (0.034 + rand() * 0.037) * (s.extra ? 0.68 : s.cluster ? 0.62 : 1);
  if ([1, 2, 14].includes(biome) && Math.abs(lat) <= 27) {
    const species =
      biome === 1
        ? ['canopy', 'canopyWide', 'canopy', 'canopyWide', 'palmFan', 'palm', 'oakWide']
        : ['palm', 'palmShort', 'palmFan', 'canopy', 'palm'];
    const model = iso === 'VNM' && lat > 18 ? 'canopy' : pick(species);
    add(s, model, height, model.startsWith('palm') ? 0.72 : 1);
  } else if ([3, 5, 6].includes(biome) || (biome === 4 && lat > 49)) {
    add(s, pick(['pine', 'pine', 'pineTall', 'spruce', 'spruce']), height, 0.85);
  } else if ([1, 2, 4, 12].includes(biome)) {
    add(s, pick(['oak', 'oakWide', 'oak', 'bush']), height * 0.88);
  } else if (biome === 13 && ['USA', 'MEX'].includes(iso) && lat > 23 && lat < 36 && lon < -104) {
    add(s, 'cactus', 0.029);
  } else if ([7, 8, 9, 12, 14].includes(biome)) {
    add(s, 'bush', height * 0.41);
  } else if ([10, 13].includes(biome)) {
    add(s, biome === 13 ? 'sandstone' : 'granite', height * 0.47);
  }
}
for (const s of [...choices.filter((r) => r.type === 'eco'), ...forest]) plant(s);
const target = 2106;
const extras = sites.filter((s) => s.extra && !s.dense).map((s) => ({ ...s, order: rand() }));
extras.sort((a, b) => a.order - b.order);
for (const s of extras) {
  if (rows.length >= target) break;
  if ([7, 8, 9, 10, 13].includes(s.biome) && rand() < 0.68) continue;
  for (const site of qualify(s)) plant(site);
}
// Fill gaps in forest polygons first, including the Amazon, Congo Basin,
// the islands of Southeast Asia and northern conifer belts.
const dense = sites.filter((s) => s.dense).map((s) => ({ ...s, order: rand() * (s.biome === 1 ? 0.48 : 1) }));
dense.sort((a, b) => a.order - b.order);
for (const s of dense) {
  if (rows.length >= 3150) break;
  const p = llv(s.lat, s.lon);
  if (reserved.some((o) => o.p.distanceToSquared(p) < (o.r + 0.0035) ** 2)) continue;
  for (const site of qualify(s)) plant(site);
}
if (rows.length < target) throw new Error('Not enough verified habitat points');
// Some triangulated archipelagos and multipart countries overlap along
// seams. Use the outermost hit seen by the camera, even at these seams.
const ray = new T.Raycaster();
for (const row of rows) {
  const [, iso, lat, lon] = row;
  const u = llv(lat, lon);
  ray.set(u.clone().multiplyScalar(2), u.negate());
  for (const [level, map] of maps.entries()) {
    const hit = ray.intersectObject(map.by.get(iso).mesh, false)[0];
    if (!hit) throw new Error('Missing ground: ' + row);
    row[7 + level] = +(hit.point.length() / R).toFixed(8);
  }
}
// Exclude riverbanks from atlas samples too, using the same mask as the renderer.
const rivers = read('_atlas/rivers.json').features.filter((f) => f.properties.featurecla === 'River');
const segments = [];
for (const { geometry: g } of rivers) {
  const lines = g.type === 'LineString' ? [g.coordinates] : g.coordinates;
  for (const line of lines)
    for (let i = 1; i < line.length; i++) {
      const [x, y] = line[i - 1],
        [x2, y2] = line[i];
      segments.push({
        x,
        y,
        dx: x2 - x,
        dy: y2 - y,
        min: Math.min(y, y2) - 0.075,
        max: Math.max(y, y2) + 0.075,
      });
    }
}
function nearRiver([, , lat, lon]) {
  return segments.some((s) => {
    if (lat < s.min || lat > s.max) return false;
    const x = lon - s.x,
      y = lat - s.y;
    const t = Math.max(0, Math.min(1, (x * s.dx + y * s.dy) / (s.dx * s.dx + s.dy * s.dy || 1)));
    return (x - t * s.dx) ** 2 + (y - t * s.dy) ** 2 < 0.075 ** 2;
  });
}
const dry = rows.filter((r) => !nearRiver(r));
fs.writeFileSync('web/data/nature.json', '[\n' + dry.map((row) => JSON.stringify(row)).join(',\n') + '\n]\n');
console.log(dry.length, 'placements in', new Set(dry.map((row) => row[1])).size, 'territories');
