/* ============================================================================
   scenery.js — cảnh vật 3D của earth-cartoon.glb.

   Cách làm: giữ NGUYÊN vị trí, hướng và tỉ lệ của từng asset trong file gốc,
   chỉ bỏ lớp trái đất cartoon (A: "Oceano" + "tierra"). Nhờ vậy mật độ và bố
   cục giống hệt bản trên Sketchfab. Hai clip animation gốc điều khiển máy bay,
   mây và sinh vật biển; tàu và đàn chim được dựng riêng, có chuyển động thật.

   Một số props cũ trong GLB bị đặt lơ lửng ngoài mặt cầu. Ta ẩn cụm cây/khối
   trang trí cũ và dựng rừng + núi bằng InstancedMesh từ các điểm đã xác nhận
   nằm trên polygon đất liền, nên không có cây/mountain nào được rải ra biển.
   ========================================================================== */
import * as THREE from '../vendor/three.module.js';
import { GLTFLoader } from '../vendor/GLTFLoader.js';
import { llv, polygonParts, normRing } from './geo.js';
import { db } from './data.js';

const GLB_URL = new URL('./earth-cartoon.glb', import.meta.url).href;

/* Tên node thuộc lớp A (trái đất cartoon) — bỏ đi. */
const EARTH_NODES = ['Oceano', 'tierra'];

/* Công trình từ model nguồn phải nằm trên polygon đất thật. */
const LAND_RE = /^edificio/i;

const DEG = Math.PI / 180;
const SCENERY_RADIAL_SCALE = 1.006;
const BIRD_RADIUS = 1.078 / SCENERY_RADIAL_SCALE;
const SHIP_RADIUS = 1.002 / SCENERY_RADIAL_SCALE;
const BIRDS_PER_FLOCK = 4;
const SHIP_ROUTE_CHECK_STEPS = 128;
// Fixed flight corridors are configuration data, not mesh coordinates: each
// ship lane is preflight-checked against land polygons before it is enabled.
const BIRD_FLOCKS = Object.freeze([
  { lat: 33, lon: -165, speed: 5.4, phase: .2 },
  { lat: 12, lon: -35, speed: 4.6, phase: 1.1 },
  { lat: -16, lon: 72, speed: 5.8, phase: 2.0 },
  { lat: 48, lon: 125, speed: 4.2, phase: 2.8 },
]);
const SHIPPING_LANES = Object.freeze([
  { lat: 30, from: -68, to: -24, speed: .78 },
  { lat: 10, from: 150, to: 205, speed: .66 },
  { lat: -30, from: -58, to: 2, speed: .72 },
  { lat: -25, from: 53, to: 91, speed: .62 },
]);
let landPolygons = null;
function buildLandIndex() {
  if (landPolygons) return landPolygons;
  landPolygons = [];
  for (const feature of db.features) {
    for (const polygon of polygonParts(feature)) {
      if (!polygon?.length) continue;
      const rings = polygon.map(ring => normRing(ring));
      const outer = rings[0];
      if (!outer?.length) continue;
      let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, meanX = 0;
      for (const [x, y] of outer) {
        minX = Math.min(minX, x); maxX = Math.max(maxX, x);
        minY = Math.min(minY, y); maxY = Math.max(maxY, y); meanX += x;
      }
      landPolygons.push({ rings, minX, maxX, minY, maxY, meanX: meanX / outer.length });
    }
  }
  return landPolygons;
}
function ringContains(ring, lon, lat) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j];
    if ((yi > lat) !== (yj > lat) && lon < (xj - xi) * (lat - yi) / ((yj - yi) || 1e-12) + xi) inside = !inside;
  }
  return inside;
}
function isLand(lon, lat) {
  for (const polygon of buildLandIndex()) {
    if (lat < polygon.minY || lat > polygon.maxY) continue;
    let x = lon;
    while (x - polygon.meanX > 180) x -= 360;
    while (x - polygon.meanX < -180) x += 360;
    if (x < polygon.minX || x > polygon.maxX || !ringContains(polygon.rings[0], x, lat)) continue;
    let inHole = false;
    for (let i = 1; i < polygon.rings.length; i++) {
      if (ringContains(polygon.rings[i], x, lat)) { inHole = true; break; }
    }
    if (!inHole) return true;
  }
  return false;
}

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

export function createScenery({ getSurfaceRadius = () => 1.0055, lowPower = false } = {}) {
  const group = new THREE.Group();
  group.name = 'scenery';
  let mixer = null;
  let holders = [];

  function createLandDecor() {
    let seed = 0x5eed3d;
    const random = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 4294967296;
    };
    const axisY = new THREE.Vector3(0, 1, 0);
    const dummy = new THREE.Object3D();
    const clearance = getSurfaceRadius() / SCENERY_RADIAL_SCALE - 0.0008;

    function pointOnLand(maxLat, coastBuffer) {
      for (let attempt = 0; attempt < 16; attempt++) {
        const z = random() * 2 - 1;
        const lat = Math.asin(z) / DEG;
        if (Math.abs(lat) > maxLat) continue;
        const lon = random() * 360 - 180;
        if (!isLand(lon, lat)) continue;
        if (coastBuffer > 0) {
          const dLon = coastBuffer / Math.max(.25, Math.cos(lat * DEG));
          if (!isLand(lon + dLon, lat) || !isLand(lon - dLon, lat)
              || !isLand(lon, lat + coastBuffer) || !isLand(lon, lat - coastBuffer)) continue;
        }
        return { lat, lon };
      }
      return null;
    }

    function addInstances(name, geometry, material, count, opts = {}) {
      const mesh = new THREE.InstancedMesh(geometry, material, count);
      mesh.name = name;
      mesh.frustumCulled = false;
      let placed = 0;
      for (let i = 0; i < count; i++) {
        const point = pointOnLand(opts.maxLat ?? 68, opts.coastBuffer ?? .45);
        if (!point) continue;
        const normal = llv(point.lat, point.lon, 1).normalize();
        dummy.position.copy(normal).multiplyScalar(clearance);
        dummy.quaternion.setFromUnitVectors(axisY, normal);
        dummy.quaternion.multiply(new THREE.Quaternion().setFromAxisAngle(axisY, random() * Math.PI * 2));
        const scale = opts.scaleMin + random() * (opts.scaleMax - opts.scaleMin);
        dummy.scale.setScalar(scale);
        dummy.updateMatrix();
        mesh.setMatrixAt(placed, dummy.matrix);
        if (opts.colors) {
          const color = new THREE.Color().setHSL(
            opts.colors.h + (random() - .5) * opts.colors.hSpread,
            opts.colors.s + (random() - .5) * opts.colors.sSpread,
            opts.colors.l + (random() - .5) * opts.colors.lSpread,
          );
          mesh.setColorAt(placed, color);
        }
        placed++;
      }
      mesh.count = placed;
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      // InstancedMesh in the vendored Three.js release has no own
      // computeBoundingSphere method; frustum culling is disabled above.
      return mesh;
    }

    const decor = new THREE.Group();
    decor.name = 'validated-land-decoration';
    const pineGeo = new THREE.ConeGeometry(.014, .043, 5, 1);
    pineGeo.translate(0, .032, 0);
    const broadGeo = new THREE.IcosahedronGeometry(.015, 0);
    broadGeo.translate(0, .034, 0);
    const rockGeo = new THREE.ConeGeometry(.027, .073, 6, 1);
    rockGeo.translate(0, .0365, 0);
    const snowGeo = new THREE.ConeGeometry(.013, .025, 6, 1);
    snowGeo.translate(0, .063, 0);

    decor.add(addInstances('pine-forest', pineGeo,
      new THREE.MeshStandardMaterial({ color: 0x287044, roughness: .95, flatShading: true }), lowPower ? 550 : 1100,
      { scaleMin: .72, scaleMax: 1.45, maxLat: 72, coastBuffer: .55,
        colors: { h: .31, hSpread: .08, s: .55, sSpread: .2, l: .31, lSpread: .16 } }));
    decor.add(addInstances('broadleaf-forest', broadGeo,
      new THREE.MeshStandardMaterial({ color: 0x438b3e, roughness: .95, flatShading: true }), lowPower ? 350 : 700,
      { scaleMin: .8, scaleMax: 1.55, maxLat: 66, coastBuffer: .55,
        colors: { h: .29, hSpread: .1, s: .58, sSpread: .2, l: .39, lSpread: .17 } }));

    const mountainCount = 80;
    decor.add(addInstances('mountains', rockGeo,
      new THREE.MeshStandardMaterial({ color: 0x9a7955, roughness: 1, flatShading: true }), lowPower ? 52 : mountainCount,
      { scaleMin: .55, scaleMax: 1.25, maxLat: 78, coastBuffer: 1.15,
        colors: { h: .105, hSpread: .08, s: .3, sSpread: .2, l: .43, lSpread: .2 } }));
    decor.add(addInstances('mountain-snowcaps', snowGeo,
      new THREE.MeshStandardMaterial({ color: 0xf3f7f5, roughness: .9, flatShading: true }), lowPower ? 18 : 32,
      { scaleMin: .55, scaleMax: 1.05, maxLat: 78, coastBuffer: 1.15,
        colors: { h: .1, hSpread: .04, s: .08, sSpread: .05, l: .93, lSpread: .06 } }));

    return decor;
  }

  function createMovingTraffic() {
    const group = new THREE.Group();
    group.name = 'moving-birds-and-ships';
    const birdMat = new THREE.MeshBasicMaterial({ color: 0x263b46, side: THREE.DoubleSide });
    const birdBody = new THREE.SphereGeometry(.002, 6, 4);
    const birdWing = new THREE.ConeGeometry(.0028, .034, 3);
    const flocks = BIRD_FLOCKS;
    const birds = [];
    for (const flock of flocks) {
      for (let i = 0; i < BIRDS_PER_FLOCK; i++) {
        const bird = new THREE.Group();
        bird.name = 'flying-bird';
        const body = new THREE.Mesh(birdBody, birdMat);
        bird.add(body);
        const left = new THREE.Group(), right = new THREE.Group();
        left.position.x = -.002;
        right.position.x = .002;
        const lwing = new THREE.Mesh(birdWing, birdMat);
        lwing.rotation.z = Math.PI / 2;
        const rwing = new THREE.Mesh(birdWing, birdMat);
        rwing.rotation.z = -Math.PI / 2;
        left.add(lwing);
        right.add(rwing);
        bird.add(left, right);
        bird.scale.setScalar(.78);
        group.add(bird);
        birds.push({ mesh: bird, left, right, flock, index: i });
      }
    }

    const shipMat = new THREE.MeshStandardMaterial({ color: 0xb74b36, roughness: .86, flatShading: true });
    const deckMat = new THREE.MeshStandardMaterial({ color: 0xf2d7a0, roughness: .9 });
    const cabinMat = new THREE.MeshStandardMaterial({ color: 0x2a6d82, roughness: .8 });
    const hullGeo = new THREE.ConeGeometry(.012, .065, 5);
    hullGeo.rotateX(Math.PI / 2);
    const deckGeo = new THREE.BoxGeometry(.018, .007, .037);
    const cabinGeo = new THREE.BoxGeometry(.012, .012, .014);
    const shipRoutes = SHIPPING_LANES.filter(route => {
      for (let i = 0; i <= SHIP_ROUTE_CHECK_STEPS; i++) {
        const lon = route.from + (route.to - route.from) * i / SHIP_ROUTE_CHECK_STEPS;
        if (isLand(lon, route.lat)) return false;
      }
      return true;
    });
    const ships = shipRoutes.map((route, i) => {
      const ship = new THREE.Group();
      ship.name = 'moving-ship';
      ship.add(new THREE.Mesh(hullGeo, shipMat));
      const deck = new THREE.Mesh(deckGeo, deckMat);
      deck.position.set(0, .004, -.002);
      ship.add(deck);
      const cabin = new THREE.Mesh(cabinGeo, cabinMat);
      cabin.position.set(0, .012, -.008);
      ship.add(cabin);
      ship.scale.setScalar(.8 + (i % 2) * .12);
      group.add(ship);
      return { mesh: ship, route, phase: i * .27 };
    });

    function orientOnGlobe(object, lat, lon, heading, radius) {
      const normal = llv(lat, lon, 1).normalize();
      const next = llv(lat, lon + heading * .1, 1).normalize();
      const tangent = next.sub(normal).normalize();
      const right = new THREE.Vector3().crossVectors(normal, tangent).normalize();
      const up = new THREE.Vector3().crossVectors(tangent, right).normalize();
      object.position.copy(normal).multiplyScalar(radius);
      object.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(right, up, tangent));
    }

    function update(time) {
      for (const { mesh, left, right, flock, index } of birds) {
        const offset = index - 1.5;
        const lon = flock.lon + time * flock.speed + offset * 1.3;
        const lat = flock.lat + Math.sin(time * .32 + flock.phase + index * .8) * 2.1 + offset * .42;
        const flap = Math.sin(time * 7.5 + flock.phase + index) * .68;
        left.rotation.z = flap;
        right.rotation.z = -flap;
        orientOnGlobe(mesh, lat, lon, 1, BIRD_RADIUS);
      }
      for (const { mesh, route, phase } of ships) {
        const span = route.to - route.from;
        const cycle = span * 2;
        const progress = ((time * route.speed + phase) % cycle + cycle) % cycle;
        const outbound = progress <= span;
        const lon = outbound ? route.from + progress : route.to - (progress - span);
        orientOnGlobe(mesh, route.lat + Math.sin(time * .7 + phase) * .16, lon,
          outbound ? 1 : -1, SHIP_RADIUS);
      }
    }
    update(0);
    return { group, update };
  }

  const traffic = createMovingTraffic();

  async function load() {
    const gltf = await new Promise((resolve, reject) => {
      new GLTFLoader().load(GLB_URL, resolve, undefined, reject);
    });
    const root = gltf.scene;

    for (const name of EARTH_NODES) {
      const n = root.getObjectByName(name);
      if (n?.parent) n.parent.remove(n);
    }

    /* Props cây trong GLB không có tọa độ địa lý tin cậy; thay bằng các cụm
       mới bên dưới, chỉ sinh trên polygon quốc gia đã kiểm tra (kể cả đảo). */
    for (const child of [...root.children]) {
      if (/^(arbol|tree|mountain|montana|barco)/i.test(child.name || '')) child.visible = false;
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

    root.add(createLandDecor());
    root.add(traffic.group);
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
    if (!reduceMotion) {
      if (mixer) mixer.update(dt);
      traffic.update(t);
    }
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
