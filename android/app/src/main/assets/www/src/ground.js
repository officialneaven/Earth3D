import * as T from '../vendor/three.module.js';
import { llv } from './geo.js';

// The visible map is faceted. Sample the actual triangle below an anchor in
// globe-local space, independent of the camera, spin and relief transform.
export function createGroundSampler(position, ranges, builtRadius, isoFor) {
  const byIso = new Map(ranges.map((r) => [isoFor(r.f), r]));
  const ray = new T.Ray(),
    a = new T.Vector3(),
    b = new T.Vector3();
  const c = new T.Vector3(),
    hit = new T.Vector3();
  const last = new Map();
  function triangle(i) {
    a.fromBufferAttribute(position, i);
    b.fromBufferAttribute(position, i + 1);
    c.fromBufferAttribute(position, i + 2);
    return ray.intersectTriangle(a, b, c, false, hit);
  }
  return (iso, lat, lon, normal) => {
    const range = byIso.get(iso);
    if (!range) return 0;
    ray.direction.copy(llv(lat, lon));
    let i = last.get(iso);
    if (i == null || !triangle(i)) {
      for (i = range.start; i < range.end && !triangle(i); i += 3) {}
      if (i >= range.end) return 0;
      last.set(iso, i);
    }
    if (normal) {
      T.Triangle.getNormal(a, b, c, normal);
      if (normal.dot(hit) < 0) normal.negate();
    }
    return hit.length() / builtRadius;
  };
}
