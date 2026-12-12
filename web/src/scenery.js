/* ============================================================================
   scenery.js — cảnh vật 3D của earth-cartoon.glb.

   Cách làm: giữ NGUYÊN vị trí, hướng và tỉ lệ của từng asset trong file gốc,
   chỉ bỏ lớp trái đất cartoon (A: "Oceano" + "tierra"). Nhờ vậy mật độ và bố
   cục giống hệt bản trên Sketchfab. File gốc có sẵn 2 clip animation (thuyền,
   máy bay, mây, cá voi), ta phát lại bằng AnimationMixer.

   Mesh "arbol" là một mesh gộp nhiều cây rải trên quả cầu. Ta lọc từng mặt
   tam giác theo cả ba đỉnh và tâm mặt trong dữ liệu đất liền thực tế để không
   giữ nhầm lá/cành nằm ngoài bờ chỉ vì tâm của nhóm hình học trúng đất.
   ========================================================================== */
import * as THREE from '../vendor/three.module.js';
import { GLTFLoader } from '../vendor/GLTFLoader.js';
import { llv, featureContains } from './geo.js';
import { db } from './data.js';

const GLB_URL = new URL('./earth-cartoon.glb', import.meta.url).href;

/* Tên node thuộc lớp A (trái đất cartoon) — bỏ đi. */
const EARTH_NODES = ['Oceano', 'tierra'];

/* Cây và nhà phải nằm trên đất thật, không nằm ngoài biển. */
const LAND_RE = /^edificio/i;

const DEG = Math.PI / 180;
const SCENERY_RADIAL_SCALE = 1.006;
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
  for (let t = 0; t < nTri; t++) {
    tris[t] = [idx.getX(t * 3), idx.getX(t * 3 + 1), idx.getX(t * 3 + 2)];
  }

  // Clip each face against real country polygons, rather than keeping an
  // entire connected island of geometry because its average happens to land
  // onshore. Some exporter meshes duplicate vertices, so connected-component
  // filtering was too coarse and left stray foliage in the ocean.
  const vertexOnLand = new Uint8Array(nVert);
  const worldOnLand = (w) => {
    const r = Math.hypot(w.x, w.y, w.z);
    if (r < 1e-9) return false;
    const lat = Math.asin(Math.max(-1, Math.min(1, w.y / r))) / DEG;
    const lon = Math.atan2(-w.z, w.x) / DEG;
    return isLand(lon, lat);
  };
  for (let v = 0; v < nVert; v++) vertexOnLand[v] = worldOnLand(wpos[v]) ? 1 : 0;

  const keptTris = [];
  let keptComp = 0;
  for (let t = 0; t < nTri; t++) {
    const [a, b, c] = tris[t];
    if (!vertexOnLand[a] || !vertexOnLand[b] || !vertexOnLand[c]) continue;
    const wa = wpos[a], wb = wpos[b], wc = wpos[c];
    const center = new THREE.Vector3(
      (wa.x + wb.x + wc.x) / 3,
      (wa.y + wb.y + wc.y) / 3,
      (wa.z + wb.z + wc.z) / 3,
    );
    if (!worldOnLand(center)) continue;
    keptTris.push(t);
    keptComp++;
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

    /* Bọc từng node trong holder để xử lý vị trí riêng mà không làm lệch
       animation hoặc co cả mesh bản đồ khi zoom. */
    holders = [];
    for (const child of [...root.children]) {
      if (!child.position) continue;
      const h = new THREE.Group();
      h.name = 'hold_' + child.name;
      if (animatedNames.has(child.name)) {
        h.position.set(0, 0, 0);
      } else {
        h.position.copy(child.position);
        // Keep only pivots that would otherwise fall inside the generated
        // surface. The parent applies SCENERY_RADIAL_SCALE once around globe
        // center, so convert this small clearance back to local coordinates.
        const minAnchorRadius = getSurfaceRadius() / SCENERY_RADIAL_SCALE + 0.001;
        if (h.position.lengthSq() > 1e-4 && h.position.length() < minAnchorRadius) {
          h.position.setLength(minAnchorRadius);
        }
      }
      child.position.set(0, 0, 0);
      h.add(child);
      root.add(h);
      holders.push(h);
    }

    group.add(root);
    // The source props were authored on a radius-1 globe; generated land is
    // radius 1.0055. A tiny radial correction seats their bases on that surface.
    group.scale.setScalar(SCENERY_RADIAL_SCALE);

    if (gltf.animations?.length) {
      mixer = new THREE.AnimationMixer(root);
      for (const clip of gltf.animations) mixer.clipAction(clip).play();
    }

    return group;
  }

  function update(dt, t) {
    const reduceMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (mixer && !reduceMotion) mixer.update(dt);
    // Giữ các asset động (máy bay, mây, thuyền) không lọt vào trong quả cầu:
    // nếu vị trí thế giới của chúng quá gần tâm thì đẩy ra ngoài.
    for (const h of holders) {
      for (const c of h.children) {
        if (c.position && c.position.length() > 0.01) {
          const worldPos = h.position.clone().add(c.position);
          const r = worldPos.length();
          const surface = getSurfaceRadius() / SCENERY_RADIAL_SCALE + 0.001;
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
    // Keep scenery rigidly registered to the globe at every zoom. Scaling a
    // merged, globe-wide tree mesh around one holder pivot made it drift away
    // from the land as the camera approached.
  }

  return { group, load, update };
}
