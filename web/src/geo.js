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

// Simplify shared TopoJSON arcs before triangulation. Both neighbors keep
// exactly the same border. Closed islands and short arcs need special care.
export function simplifyTopology(topo, tolerance) {
  const [sx,sy]=topo.transform.scale;
  const arcs=topo.arcs.map(arc=>{
    if(arc.length<8)return arc;
    let x=0,y=0;
    const points=arc.map(([dx,dy])=>[x+=dx,y+=dy]);
    const last=points.length-1;
    const keep=new Uint8Array(points.length);
    keep[0]=keep[last]=1;
    const pending=[0,last];
    while(pending.length){
      const end=pending.pop(),start=pending.pop();
      const [a,b]=points[start];
      const dx=(points[end][0]-a)*sx,dy=(points[end][1]-b)*sy;
      const length=dx*dx+dy*dy;
      let far=0, max=tolerance*tolerance;
      for(let i=start+1;i<end;i++){
        const u=(points[i][0]-a)*sx,v=(points[i][1]-b)*sy;
        const t=length ? Math.min(1,Math.max(0,(u*dx+v*dy)/length)) : 0;
        const distance=(u-t*dx)**2+(v-t*dy)**2;
        if(distance>max){max=distance;far=i;}
      }
      if(far){keep[far]=1;pending.push(start,far,far,end);}
    }
    const simplified=[];
    x=0;y=0;
    for(let i=0;i<points.length;i++){
      if(!keep[i])continue;
      simplified.push([points[i][0]-x,points[i][1]-y]);
      [x,y]=points[i];
    }
    return simplified.length<5 ? arc : simplified;
  });
  return {...topo,arcs};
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
  const span = out[out.length - 1][0] - out[0][0];
  if (Math.abs(span) > 350 && out.every(p => p[1] < -60)) {
    const end = out[0][0] + Math.sign(span) * 360;
    out.push([end, out[0][1]], [end, -90], [out[0][0], -90]);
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

// One geographic index for picking, scenery, and verification. Each island
// has its own longitude branch, including islands across the date line.
const regions = new WeakMap();
function indexed(f) {
  if (!regions.has(f)) {
    regions.set(f, polygonParts(f).filter(p => p[0]?.length).map(poly => {
      const outer = normRing(poly[0]);
      let west = Infinity, east = -Infinity, south = Infinity, north = -Infinity;
      for (const [x, y] of outer) {
        west = Math.min(x, west); east = Math.max(x, east);
        south = Math.min(y, south); north = Math.max(y, north);
      }
      const center = (west + east) / 2;
      return { west, east, south, north, center, outer,
        holes: poly.slice(1).map(h => normRing(h, center)) };
    }));
  }
  return regions.get(f);
}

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

// A coastline or lake can pass between samples, even if all four corners
// are inland. Conservatively reject any segment whose bounds touch the box.
function nearBoundary(ring, x, y, dx, dy) {
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[j], b = ring[i];
    if (Math.max(a[1], b[1]) < y - dy || Math.min(a[1], b[1]) > y + dy) continue;
    if (Math.max(a[0], b[0]) >= x - dx && Math.min(a[0], b[0]) <= x + dx) return true;
  }
  return false;
}

export function featureContains(f, lon, lat, dx = 0, dy = 0) {
  for (const p of indexed(f)) {
    if (lat < p.south || lat > p.north) continue;
    const x = lon + 360 * Math.round((p.center - lon) / 360);
    if (x < p.west || x > p.east || !pointInNormRing(p.outer, x, lat)) continue;
    if (p.holes.some(h => pointInNormRing(h, x, lat))) continue;
    if ((dx || dy) && (nearBoundary(p.outer, x, lat, dx, dy) ||
        p.holes.some(h => nearBoundary(h, x, lat, dx, dy)))) continue;
    return true;
  }
  return false;
}

// Local +X east, +Y north, +Z away from the surface.
export function localFrame(lat, lon) {
  const up = llv(lat, lon);
  const east = llv(0, lon + 90);
  const north = new THREE.Vector3().crossVectors(up, east);
  return new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(east, north, up));
}
