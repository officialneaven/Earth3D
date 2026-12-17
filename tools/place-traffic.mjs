// Generate non-overlapping clearances using the full map and both simplified
// maps. All concentric school routes fit within each tested disk.
import { maps } from './map-surfaces.mjs';
import { llv, featureContains, polygonParts } from '../web/src/geo.js';
import fs from 'node:fs';
const manifest = JSON.parse(fs.readFileSync('web/data/models.json'));
const deg = Math.PI / 180;
const reserved = manifest.landmarks.map((a) => [
  llv(a.lat, a.lon),
  ['island', 'volcano'].includes(a.model) ? 11 : 2,
]);
for (const [lat, lon] of [
  [-13, -149],
  [28, -47],
  [-30, 59],
])
  reserved.push([llv(lat, lon), 9]);
const edges = [];
for (const m of maps)
  for (const { f } of m.all) {
    for (const rings of polygonParts(f))
      for (const ring of rings) {
        for (let i = 1; i < ring.length; i++) {
          const [x, y] = ring[i - 1],
            [x1, y1] = ring[i];
          edges.push({ x, y, x1, y1 });
        }
      }
  }
const lanes = [];
let seed = 579;
function rand() {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
  return seed / 4294967296;
}
function add(type, lat, lon, span) {
  const center = llv(lat, lon),
    clearance = span + (type === 'mackerel' ? 1.62 : 2.1);
  if (reserved.some(([c, r]) => center.distanceTo(c) < (r + clearance) * deg)) return false;
  if (maps.some((m) => m.all.some(({ f }) => featureContains(f, lon, lat)))) return false;
  const dx = clearance / Math.cos(lat * deg);
  for (const e of edges) {
    if ((e.y < lat - clearance && e.y1 < lat - clearance) || (e.y > lat + clearance && e.y1 > lat + clearance))
      continue;
    const a = e.x - lon - 360 * Math.round((e.x - lon) / 360);
    const b = e.x1 - lon - 360 * Math.round((e.x1 - lon) / 360);
    if (Math.abs(a - b) < 180 && Math.min(a, b) < dx && Math.max(a, b) > -dx) return false;
  }
  reserved.push([center, clearance]);
  const period = (type === 'sail' || type === 'boat' ? 36 : 15) + rand() * 11;
  lanes.push(
    [type, lat, lon, span, span * 0.54, rand() * Math.PI, period, rand()].map((v) =>
      typeof v === 'number' ? +v.toFixed(5) : v,
    ),
  );
  return true;
}
for (const [type, lat, lon, span] of [
  ['sail', 15, 114, 1.4],
  ['mackerel', 9, 114, 0.72],
  ['mackerel', 10.5, 112.5, 0.8],
  ['mackerel', 8.2, 112.3, 0.84],
  ['dolphin', 10, 113, 1.2],
  ['tuna', 16, 132, 2.2],
  ['boat', 12, 89, 2.5],
  ['mackerel', -3, 72, 1.8],
  ['sail', 32, -44, 2.4],
])
  add(type, lat, lon, span);
for (const [type, number] of Object.entries({ sail: 27, boat: 27, dolphin: 24, tuna: 36, mackerel: 36 })) {
  let attempts = 0;
  while (lanes.filter((row) => row[0] === type).length < number) {
    if (++attempts > 12000) throw new Error('No room for ' + type);
    add(type, rand() * 113 - 57, rand() * 360 - 180, 1.55 + rand() * 1.85);
  }
}
fs.writeFileSync('web/data/lanes.json', JSON.stringify(lanes) + '\n');
console.log(lanes.length, 'verified marine lanes');
