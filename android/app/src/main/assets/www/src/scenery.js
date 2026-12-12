/* ============================================================================
   scenery.js — cảnh vật 3D của earth-cartoon.glb.

   Cách làm: giữ NGUYÊN vị trí, hướng và tỉ lệ của từng asset trong file gốc,
   chỉ bỏ lớp trái đất cartoon (A: "Oceano" + "tierra"). Nhờ vậy mật độ và bố
   cục giống hệt bản trên Sketchfab. File gốc có sẵn 2 clip animation (thuyền,
   máy bay, mây, cá voi), ta phát lại bằng AnimationMixer.

   Mesh "arbol" là MỘT mesh gộp nhiều cây rải khắp quả cầu, có cây nằm ngoài
   biển. Ta tách mesh này thành các thành phần liên thông (connected components)
   và chỉ giữ những thành phần có tâm nằm trên đất thật (isLand). Nhờ vậy cây
   chỉ xuất hiện trên đất liền.
   ========================================================================== */
import * as THREE from '../vendor/three.module.js';
import { GLTFLoader } from '../vendor/GLTFLoader.js';
import { llv, featureContains } from './geo.js';
import { db } from './data.js';

const GLB_URL = './src/earth-cartoon.glb';

/* Tên node thuộc lớp A (trái đất cartoon) — bỏ đi. */
const EARTH_NODES = ['Oceano', 'tierra'];

/* Cây và nhà phải nằm trên đất thật, không nằm ngoài biển. */
const LAND_RE = /^edificio/i;

const DEG = Math.PI / 180;
const isLand = (lon, lat) => db.features.some(f => featureContains(f, lon, lat));

/** Tìm điểm đất gần nhất quanh một toạ độ (nếu điểm gốc rơi ra biển). */
function nearestLand(lat, lon) {
  for (let d = 1; d <= 7; d += .7) {
    for (let k = 0; k < 18; k++) {
      const a = (k / 18) * Math.PI * 2;
      const la = lat + Math.sin(a) * d;
      const lo = lon + Math.cos(a) * d / Math.max(.3, Math.cos(lat * DEG));
      if (Math.abs(la) > 84) continue;
      if (isLand(lo, la)) return { lat: la, lon: lo };
    }
  }
  return null;
}

/**
 * Tách mesh thành các thành phần liên thông (connected components) theo đỉnh
 * chia sẻ, giữ lại chỉ những thành phần có tâm nằm trên đất thật.
 * Trả về số thành phần giữ lại.
 */
function splitLandComponents(mesh) {
  const geom = mesh.geometry;
  if (!geom || !geom.index) return 0;
  const pos = geom.attributes.position;
  const idx = geom.index;
  const nVert = pos.count;
  const nTri = Math.floor(idx.count / 3);
  if (nVert === 0 || nTri === 0) return 0;

  mesh.updateMatrixWorld(true);
  const M = mesh.matrixWorld;

  // vị trí thế giới của từng đỉnh
  const wpos = new Array(nVert);
  for (let i = 0; i < nVert; i++) {
    const v = new THREE.Vector3(pos.getX(i), pos.getY(i), pos.getZ(i));
    v.applyMatrix4(M);
    wpos[i] = v;
  }

  // tam giác
  const tris = new Array(nTri);
  const vertTris = Array.from({ length: nVert }, () => []);
  for (let t = 0; t < nTri; t++) {
    const a = idx.getX(t * 3);
    const b = idx.getX(t * 3 + 1);
    const c = idx.getX(t * 3 + 2);
    tris[t] = [a, b, c];
    vertTris[a].push(t);
    vertTris[b].push(t);
    vertTris[c].push(t);
  }

  // union-find trên tam giác (ghép nếu chia sẻ đỉnh)
  const parent = Array.from({ length: nTri }, (_, i) => i);
  const find = (x) => {
    while (parent[x] !== x) { parent[x] = parent[parent[x]]; x = parent[x]; }
    return x;
  };
  const union = (a, b) => {
    const ra = find(a), rb = find(b);
    if (ra !== rb) parent[ra] = rb;
  };
  for (let v = 0; v < nVert; v++) {
    const ts = vertTris[v];
    for (let k = 1; k < ts.length; k++) union(ts[0], ts[k]);
  }

  // nhóm tam giác theo thành phần
  const compMap = new Map();
  for (let t = 0; t < nTri; t++) {
    const r = find(t);
    if (!compMap.has(r)) compMap.set(r, []);
    compMap.get(r).push(t);
  }

  // giữ thành phần có tâm trên đất
  const keptTris = [];
  let keptComp = 0;
  for (const triList of compMap.values()) {
    const vset = new Set();
    for (const t of triList) {
      const [a, b, c] = tris[t];
      vset.add(a); vset.add(b); vset.add(c);
    }
    let cx = 0, cy = 0, cz = 0;
    for (const v of vset) { const w = wpos[v]; cx += w.x; cy += w.y; cz += w.z; }
    const n = vset.size || 1;
    cx /= n; cy /= n; cz /= n;
    const rlen = Math.hypot(cx, cy, cz);
    if (rlen < 1e-9) continue;
    const lat = Math.asin(Math.max(-1, Math.min(1, cy / rlen))) / DEG;
    const lon = Math.atan2(-cz, cx) / DEG;
    if (isLand(lon, lat)) {
      keptTris.push(...triList);
      keptComp++;
    }
  }

  if (keptTris.length === 0) {
    mesh.visible = false;
    return 0;
  }

  // tập đỉnh được dùng
  const used = new Set();
  for (const t of keptTris) {
    const [a, b, c] = tris[t];
    used.add(a); used.add(b); used.add(c);
  }
  const remap = new Map();
  let newCount = 0;
  for (const v of used) remap.set(v, newCount++);

  // mảng index mới
  const idxCtor = newCount > 65535 ? Uint32Array : Uint16Array;
  const newIndex = new idxCtor(keptTris.length * 3);
  let k = 0;
  for (const t of keptTris) {
    const [a, b, c] = tris[t];
    newIndex[k++] = remap.get(a);
    newIndex[k++] = remap.get(b);
    newIndex[k++] = remap.get(c);
  }

  // mảng thuộc tính mới (giữ mọi attribute)
  const attrNames = Object.keys(geom.attributes);
  const newAttrs = {};
  for (const name of attrNames) {
    const a = geom.attributes[name];
    newAttrs[name] = new (a.array.constructor)(newCount * a.itemSize);
  }
  for (const oldV of used) {
    const newI = remap.get(oldV);
    for (const name of attrNames) {
      const a = geom.attributes[name];
      const itemSize = a.itemSize;
      const src = a.array;
      const dst = newAttrs[name];
      for (let c = 0; c < itemSize; c++) {
        dst[newI * itemSize + c] = src[oldV * itemSize + c];
      }
    }
  }

  const newGeom = new THREE.BufferGeometry();
  for (const name of attrNames) {
    const a = geom.attributes[name];
    newGeom.setAttribute(name, new THREE.BufferAttribute(newAttrs[name], a.itemSize));
  }
  newGeom.setIndex(new THREE.BufferAttribute(newIndex, 1));
  newGeom.computeBoundingSphere();
  newGeom.computeBoundingBox();

  geom.dispose();
  mesh.geometry = newGeom;
  return keptComp;
}

export function createScenery({ getSurfaceRadius = () => 1.0055 } = {}) {
  const group = new THREE.Group();
  group.name = 'scenery';
  let mixer = null;
  let holders = [];

  async function load() {
    const gltf = await new Promise((resolve, reject) => {
      new GLTFLoader().load(GLB_URL, resolve, undefined, reject);
    });
    const root = gltf.scene;

    for (const name of EARTH_NODES) {
      const n = root.getObjectByName(name);
      if (n?.parent) n.parent.remove(n);
    }

    /* Mesh arbol: tách thành phần liên thông, chỉ giữ trên đất thật. */
    for (const child of [...root.children]) {
      if (!/^arbol/i.test(child.name || '')) continue;
      // child có thể là Mesh hoặc Group chứa mesh
      const meshes = child.isMesh ? [child] : [];
      if (!child.isMesh) child.traverse(o => { if (o.isMesh) meshes.push(o); });
      let keptTotal = 0;
      for (const m of meshes) keptTotal += splitLandComponents(m);
      if (keptTotal === 0) child.visible = false;
    }

    /* Dời nhà đang nằm trên biển vào bờ gần nhất, giữ hướng xoay. */
    for (const child of [...root.children]) {
      if (!child.visible || !LAND_RE.test(child.name || '')) continue;
      const p = child.position;
      const r = p.length();
      if (!r) continue;
      const lat = Math.asin(p.y / r) / DEG;
      const lon = Math.atan2(-p.z, p.x) / DEG;
      if (isLand(lon, lat)) continue;
      const hit = nearestLand(lat, lon);
      if (!hit) { child.visible = false; continue; }
      const p2 = llv(hit.lat, hit.lon, r);
      const q = new THREE.Quaternion().setFromUnitVectors(
        p.clone().normalize(), p2.clone().normalize());
      child.quaternion.premultiply(q);
      child.position.copy(p2);
    }

    /* Các node được animation điều khiển: holder đặt tại gốc để không bị
       "nhân đôi" vị trí (position holder + position animation). */
    const rootNames = root.children.map(c => c.name).filter(Boolean);
    const animatedNames = new Set();
    for (const clip of (gltf.animations || [])) {
      for (const track of clip.tracks) {
        for (const rn of rootNames) {
          if (track.name === rn || track.name.startsWith(rn + '.')) { animatedNames.add(rn); break; }
        }
      }
    }

    /* Bọc mỗi asset trong holder tại chỗ: thu nhỏ holder thì asset nhỏ đi
       nhưng vẫn nằm nguyên trên mặt cầu (không bị quả cầu nuốt khi zoom). */
    holders = [];
    for (const child of [...root.children]) {
      if (!child.position) continue;
      const h = new THREE.Group();
      h.name = 'hold_' + child.name;
      if (animatedNames.has(child.name)) {
        h.position.set(0, 0, 0);
      } else {
        h.position.copy(child.position);
        // Assets are authored just above the original sphere. Keep their
        // pivots outside the real land surface after removing the old global
        // 0.985 shrink that pushed them below land at close zoom.
        const minAnchorRadius = getSurfaceRadius() + 0.016;
        if (h.position.lengthSq() > 1e-4 && h.position.length() < minAnchorRadius) {
          h.position.setLength(minAnchorRadius);
        }
      }
      child.position.set(0, 0, 0);
      h.userData.zoomScaleSafe = !animatedNames.has(child.name) && h.position.lengthSq() > 1e-4;
      h.add(child);
      root.add(h);
      holders.push(h);
    }

    group.add(root);
    // Keep scenery in the same unit sphere as the land and ocean meshes.
    group.scale.setScalar(1);

    if (gltf.animations?.length) {
      mixer = new THREE.AnimationMixer(root);
      for (const clip of gltf.animations) mixer.clipAction(clip).play();
    }

    return group;
  }

  function update(dt, t, camDist = 3.2) {
    const reduceMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (mixer && !reduceMotion) mixer.update(dt);
    // Giữ các asset động (máy bay, mây, thuyền) không lọt vào trong quả cầu:
    // nếu vị trí thế giới của chúng quá gần tâm thì đẩy ra ngoài.
    for (const h of holders) {
      for (const c of h.children) {
        if (c.position && c.position.length() > 0.01) {
          const worldPos = h.position.clone().add(c.position);
          const r = worldPos.length();
          const surface = getSurfaceRadius() + 0.016;
          if (r > 0 && r < surface) {
            const target = worldPos.clone().setLength(surface);
            c.position.copy(target.sub(h.position));
          }
        }
      }
    }
    // Scenery shares the geographic frame with the land. An independent wobble
    // visibly drifted trees/buildings away from their countries while zooming.
    group.rotation.set(0, 0, 0);
    // Shrink only anchored static props around their own pivot. Scaling a root
    // animated around the globe origin pulled it inward through the surface.
    const k = Math.min(1, Math.max(.72, camDist / 3.2));
    for (const h of holders) h.scale.setScalar(h.userData.zoomScaleSafe ? k : 1);
  }

  return { group, load, update };
}
