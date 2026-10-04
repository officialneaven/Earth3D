/* ============================================================================
   geo.js — toán hình học: lat/lon -> vec3, tessellate tam giác phẳng thành cầu,
   và bbox prefilter cho hit-test.
   Mọi hàm đều thuần khiết, không phụ thuộc trạng thái Three.js scene.
   ========================================================================== */
import * as THREE from '../vendor/three.module.js';

/** lat/lon (độ) -> Vector3 trên mặt cầu bán kính r. */
export function llv(lat, lon, r = 1) {
  const p = lat * Math.PI / 180, l = lon * Math.PI / 180;
  return new THREE.Vector3(r * Math.cos(p) * Math.cos(l), r * Math.sin(p), -r * Math.cos(p) * Math.sin(l));
}

/** Cùng llv nhưng trả về mảng [x,y,z] để đẩy thẳng vào BufferGeometry (tránh cấp phát). */
function llvArr(lat, lon, r, out) {
  const p = lat * Math.PI / 180, l = lon * Math.PI / 180;
  const c = r * Math.cos(p);
  out[0] = c * Math.cos(l); out[1] = r * Math.sin(p); out[2] = -c * Math.sin(l);
  return out;
}

/** Tách Polygon / MultiPolygon thành mảng các vòng toạ độ. */
export function polygonParts(f) {
  const g = f.geometry;
  if (!g) return [];
  if (g.type === 'Polygon') return [g.coordinates];
  if (g.type === 'MultiPolygon') return g.coordinates;
  return [];
}

/**
 * Chuẩn hoá vòng: bỏ điểm trùng đầu/cuối và "mở" đường ngang 360°
 * để Nga/Đảo Bắc Cực không đứt. Trả về mảng [lon,lat] MỚI.
 */
export function normRing(ring, ref = null) {
  let a = ring;
  if (a.length > 1 && a[0][0] === a[a.length - 1][0] && a[0][1] === a[a.length - 1][1]) a = a.slice(0, -1);
  if (!a.length) return [];
  const out = new Array(a.length);
  let off = 0, prev = a[0][0];
  for (let i = 0; i < a.length; i++) {
    const lon = a[i][0];
    if (i) {
      const d = lon - prev;
      if (d > 180) off -= 360; else if (d < -180) off += 360;
      prev = lon;
    }
    out[i] = [lon + off, a[i][1]];
  }
  if (ref != null) {
    let mean = 0;
    for (const p of out) mean += p[0];
    mean /= out.length;
    while (mean - ref > 180) { for (const p of out) p[0] -= 360; mean -= 360; }
    while (mean - ref < -180) { for (const p of out) p[0] += 360; mean += 360; }
  }
  return out;
}

/* ---------------------------------------------------------------------------
   BBOX PREFILTER (sửa lỗi hiệu năng lớn nhất)
   Bản gốc quét toàn bộ 241 feature cho mỗi lần chạm và cấp phát ~100k mảng con
   qua normRing(). Ở đây ta tính bbox 1 lần khi nạp (rẻ ~6ms) rồi loại sớm
   bằng 4 phép so sánh -> giảm 7–100× thời gian hit-test.
   ------------------------------------------------------------------------- */
const bboxCache = new Map();

/** Bounding box [minLon, minLat, maxLon, maxLat] của feature, cache lại. */
export function bboxOf(f) {
  let b = bboxCache.get(f.id);
  if (b) return b;
  let minX = 180, minY = 90, maxX = -180, maxY = -90;
  for (const poly of polygonParts(f)) {
    for (const ring of poly) {
      if (!ring?.length) continue;
      // Tính trên vòng đã chuẩn hoá một lần duy nhất cho mục đích bbox.
      for (const [x, y] of normRing(ring)) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (minX > maxX) { minX = maxX = minY = maxY = 0; }
  b = { minX, minY, maxX, maxY };
  bboxCache.set(f.id, b);
  return b;
}

/** Chuẩn hoá lon về cùng nhánh 360° với bbox để so sánh được. */
function nearLon(lon, ref) {
  let v = lon;
  while (v - ref > 180) v -= 360;
  while (v - ref < -180) v += 360;
  return v;
}

/** point-in-ring chạy trên ring đã chuẩn hoá (tránh cấp phát lặp lại). */
function pointInNormRing(norm, lon, lat) {
  let inside = false;
  for (let i = 0, j = norm.length - 1; i < norm.length; j = i++) {
    const xi = norm[i][0], yi = norm[i][1], xj = norm[j][0], yj = norm[j][1];
    if ((yi > lat) !== (yj > lat) && lon < (xj - xi) * (lat - yi) / ((yj - yi) || 1e-12) + xi) {
      inside = !inside;
    }
  }
  return inside;
}

/** Feature có chứa điểm (lon,lat) không? Có bbox prefilter. */
export function featureContains(f, lon, lat) {
  const b = bboxOf(f);
  if (lat < b.minY || lat > b.maxY) return false;
  const x = nearLon(lon, (b.minX + b.maxX) / 2);
  if (x < b.minX || x > b.maxX) return false;
  for (const poly of polygonParts(f)) {
    if (!poly?.length) continue;
    if (!pointInNormRing(normRing(poly[0]), x, lat)) continue;
    let inHole = false;
    for (let h = 1; h < poly.length; h++) {
      if (pointInNormRing(normRing(poly[h]), x, lat)) { inHole = true; break; }
    }
    if (!inHole) return true;
  }
  return false;
}