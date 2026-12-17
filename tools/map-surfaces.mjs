// Run from the Earth3D repo root with Node 22. Read-only, no browser or network.
import fs from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import { createGroundSampler } from '../web/src/ground.js';
import * as T from '../web/vendor/three.module.js';
import { simplifyTopology, polygonParts, llv, featureContains } from '../web/src/geo.js';
import { mapFeatures } from '../web/src/data.js';

const read = (p) => fs.readFileSync(p, 'utf8');
const topo = JSON.parse(read('web/data/countries-50m.json'));
const meta = JSON.parse(read('web/data/countries.json'));

const scope = {};
vm.runInNewContext(read('web/vendor/topojson-client.min.js'), scope);
globalThis.topojson = scope.topojson;
const globe = read('web/src/globe.js').replaceAll('\r', '');
const body = globe
  .slice(globe.indexOf('function countryGeometry('), globe.indexOf('  const dashMaterials'))
  .trim();
assert(body.startsWith('function countryGeometry(') && body.includes('return g;'));
const num = (k) => Number(globe.match(new RegExp('const ' + k + '\\s*=\\s*([.0-9]+)'))[1]);
const R = num('LAND_R_RELIEF'),
  F = num('LAND_R_FLAT'),
  O = num('OCEAN_R');
// Compile only the project's pure triangulation function using the same Three.js instance.
const geometry = vm.runInNewContext(body + '\ncountryGeometry', {
  THREE: T,
  polygonParts,
  llv,
  Math,
  MAX_EDGE_RAD: (num('MAX_EDGE_RAD') * Math.PI) / 180,
  MAX_DEPTH: num('MAX_DEPTH'),
});
const metaById = new Map(meta.map((m) => [m.cca3 === 'KOS' ? '0XK' : String(m.ccn3).padStart(3, '0'), m]));
const mat = new T.MeshBasicMaterial({ side: T.DoubleSide });

const map = (tol) => {
  const data = tol ? simplifyTopology(topo, tol) : topo;
  const all = mapFeatures(data).map((f) => {
    const iso = metaById.get(String(f.id).padStart(3, '0'))?.cca3 || '?';
    const g = geometry(f, R);
    const positions = g.attributes.position;
    const sample = createGroundSampler(positions, [{ start: 0, end: positions.count, f }], R, () => iso);
    return { f, iso, sample, mesh: new T.Mesh(g, mat) };
  });
  return { all, by: new Map(all.map((m) => [m.iso, m])) };
};
const maps = [0, 0.018, 0.035].map(map);

export { maps, R, F, O };
export function ratios(iso, lat, lon) {
  return maps.map((m) => m.by.get(iso)?.sample(iso, lat, lon) ?? 0);
}
export function inside(iso, lat, lon, margin) {
  const dx = margin / Math.cos((lat * Math.PI) / 180);
  return maps.every((m) => {
    const country = m.by.get(iso);
    return country && featureContains(country.f, lon, lat, dx, margin);
  });
}
