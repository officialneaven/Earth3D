import * as T from '../vendor/three.module.js';
import { featureContains, llv, localFrame } from './geo.js';
import { db, flagSrc } from './data.js';
import { habitats, createWildlife } from './wildlife.js';

const peaks = [
  ['NPL', 28.45, 84.05],
  ['CHN', 30, 88],
  ['PAK', 35.6, 74.5],
  ['USA', 39, -106],
  ['CAN', 52, -117],
  ['PER', -10, -76.7],
  ['CHL', -31, -70.5],
  ['ARG', -37, -70],
  ['CHE', 46.55, 8],
  ['ITA', 46.4, 11.6],
  ['ETH', 11, 39],
  ['MAR', 31.4, -7.9],
  ['MNG', 47, 94],
  ['RUS', 51, 87],
  ['NZL', -43.5, 170.3],
  ['TZA', -3.07, 37.35],
];
const RAD = Math.PI / 180;
const greens = [0x279752, 0x56b943, 0x11854c, 0x68b63f];

export function forestPoints(features, count) {
  let seed = 37814;
  const random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
  const avoid = [...Object.values(habitats), ...peaks].map(([, lat, lon]) => llv(lat, lon));
  const trees = [];
  const entries = [...features];
  for (let i = 0; i < count * 35 && trees.length < count; i++) {
    const lat = random() * 118 - 55,
      lon = random() * 360 - 180;
    // Leave ice caps, tundra and broad desert belts bare.
    if (
      (lat > 14 && lat < 34 && lon > -18 && lon < 60) ||
      (lat > 34 && lat < 47 && lon > 52 && lon < 113) ||
      (lat < -18 && lat > -32 && lon > 115 && lon < 144) ||
      (lat < -15 && lat > -30 && lon > -77 && lon < -67)
    )
      continue;
    const entry = entries.find(
      ([iso, f]) => iso !== 'GRL' && iso !== 'ISL' && featureContains(f, lon, lat),
    );
    if (!entry) continue;
    const [iso, f] = entry,
      normal = llv(lat, lon);
    if (
      avoid.some((v) => v.distanceToSquared(normal) < 0.006) ||
      trees.some((p) => normal.distanceToSquared(p.normal) < 0.0015)
    )
      continue;
    const scale = 0.68 + random() * 0.45;
    const buffer = scale * 0.83,
      dx = buffer / Math.cos(lat * RAD);
    let clear = true;
    for (let k = 0; k < 8; k++) {
      if (
        !featureContains(
          f,
          lon + dx * Math.cos((k * Math.PI) / 4),
          lat + buffer * Math.sin((k * Math.PI) / 4),
        )
      ) {
        clear = false;
        break;
      }
    }
    if (clear)
      trees.push({
        iso,
        lat,
        lon,
        normal,
        scale,
        color: greens[Math.floor(random() * 4)],
        pine: lat > 42 || random() < 0.32,
      });
  }
  return trees;
}

function landDecor(host, features, lowPower) {
  const trees = forestPoints(features, lowPower ? 220 : 380);
  const mountains = peaks
    .filter(([iso, lat, lon]) => features.has(iso) && featureContains(features.get(iso), lon, lat))
    .map(([, lat, lon]) => ({ normal: llv(lat, lon), scale: 1 }));
  const dummy = new T.Object3D(),
    axis = new T.Vector3(0, 1, 0);
  function batch(items, geo, color, height) {
    const mesh = new T.InstancedMesh(
      geo,
      new T.MeshLambertMaterial({ color: new T.Color(color).convertSRGBToLinear() }),
      items.length,
    );
    mesh.frustumCulled = false;
    items.forEach(({ normal, scale, color: shade }, i) => {
      dummy.position.copy(normal).multiplyScalar(1 + height * scale);
      dummy.quaternion.setFromUnitVectors(axis, normal);
      dummy.scale.setScalar(scale);
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
      if (shade && color === 0xffffff) mesh.setColorAt(i, new T.Color(shade).convertSRGBToLinear());
    });
    host.add(mesh);
  }
  batch(trees, new T.CylinderGeometry(0.003, 0.004, 0.022, 5), 0x754529, 0.009);
  batch(
    trees.filter((p) => p.pine),
    new T.ConeGeometry(0.013, 0.041, 7),
    0xffffff,
    0.031,
  );
  batch(
    trees.filter((p) => !p.pine),
    new T.IcosahedronGeometry(0.013, 0).scale(1, 1.24, 1),
    0xffffff,
    0.029,
  );
  batch(mountains, new T.ConeGeometry(0.023, 0.059, 6), 0x98634a, 0.028);
  batch(mountains, new T.ConeGeometry(0.0085, 0.021, 6), 0xfffafa, 0.047);
}

// The entire route, including the turn at each end, stays over water.
function marineTraffic(host) {
  const ocean = new T.Group();
  host.add(ocean);
  const material = new Map();
  function mesh(parent, geo, color, x = 0, y = 0, z = 0) {
    if (!material.has(color)) material.set(color, new T.MeshLambertMaterial({ color }));
    const m = new T.Mesh(geo, material.get(color));
    m.position.set(x, y, z);
    parent.add(m);
    return m;
  }
  const lanes = [
    [21, -48, 10],
    [-16, -128, 15],
    [-28, 76, 10],
    [33, 164, 8],
    [-37, -24, 10],
    [7, 69, 3],
  ];
  const boats = [];
  lanes.forEach(([lat, lon, span], i) => {
    const route = (t) => [lat + Math.sin(t) * 2, lon + span * Math.cos(t)];
    for (let j = 0; j < 180; j++) {
      const [a, b] = route((j * Math.PI) / 90);
      if (db.features.some((f) => featureContains(f, b, a))) return;
    }
    const pivot = new T.Group(),
      model = new T.Group();
    ocean.add(pivot);
    pivot.add(model);
    const fish = i % 2 === 0;
    let tail;
    if (fish) {
      mesh(model, new T.SphereGeometry(1, 10, 7), 0x278ce2).scale.set(0.037, 0.017, 0.016);
      tail = new T.Group();
      tail.position.x = -0.026;
      model.add(tail);
      for (const s of [-1, 1]) {
        mesh(tail, new T.SphereGeometry(1, 7, 5), 0x256ce8, -0.013, s * 0.008).scale.set(
          0.017,
          0.006,
          0.005,
        );
        tail.children[tail.children.length - 1].rotation.z = -s * 0.63;
        mesh(model, new T.SphereGeometry(0.003, 6, 4), 0xffffff, 0.021, 0.009 * s, 0.011);
        mesh(model, new T.SphereGeometry(0.0017, 6, 4), 0x142543, 0.022, 0.009 * s, 0.013);
      }
      mesh(model, new T.ConeGeometry(0.008, 0.018, 4), 0x194fae, -0.008, 0, 0.016).rotation.x =
        Math.PI / 2;
    } else {
      mesh(model, new T.SphereGeometry(1, 8, 5), 0xd76d25).scale.set(0.036, 0.012, 0.009);
      mesh(model, new T.BoxGeometry(0.042, 0.017, 0.01), 0xfff3db, 0, 0, 0.007);
      mesh(model, new T.BoxGeometry(0.014, 0.012, 0.01), 0x244963, -0.009, 0, 0.016);
    }
    boats.push((t) => {
      const u = t * 0.18 + i * 2,
        [a, b] = route(u);
      pivot.position.copy(llv(a, b, 1.001));
      pivot.quaternion.copy(localFrame(a, b));
      model.rotation.z = Math.atan2(2 * Math.cos(u), -span * Math.sin(u) * Math.cos(a * RAD));
      model.rotation.x = 0.12 * Math.sin(t * 3);
      if (tail) tail.rotation.z = 0.65 * Math.sin(t * 6);
    });
  });
  // A single dynamic batch for the migrating flocks.
  const verts = new T.BufferAttribute(new Float32Array(3 * 4 * 6 * 3), 3);
  const geo = new T.BufferGeometry().setAttribute('position', verts);
  const flock = new T.Mesh(geo, new T.MeshBasicMaterial({ color: 0x26394a, side: T.DoubleSide }));
  flock.frustumCulled = false;
  host.add(flock);
  // Low cloud banks over open water glide together in one draw.
  const banks = [
    [12, 143],
    [-28, 89],
    [47, -34],
    [-12, -106],
    [27, -145],
    [-37, -15],
  ];
  const clouds = new T.InstancedMesh(
    new T.IcosahedronGeometry(1, 1),
    new T.MeshLambertMaterial({ color: 0xe7f6ff, transparent: true, opacity: 0.82, depthWrite: false }),
    banks.length * 3,
  );
  clouds.frustumCulled = false;
  host.add(clouds);
  const puff = new T.Object3D();
  const vertex = new T.Vector3();
  return (t) => {
    for (const move of boats) move(t);
    banks.forEach(([lat, lon], i) => {
      const drift = lon + Math.sin(t * 0.18 + i) * 4;
      puff.quaternion.copy(localFrame(lat, drift));
      for (let k = -1; k <= 1; k++) {
        puff.position.copy(llv(lat + (k ? 0 : 0.68), drift + k * 1.65, 1.064));
        puff.scale.set(0.027, k ? 0.015 : 0.023, 0.018);
        puff.updateMatrix();
        clouds.setMatrixAt(3 * i + k + 1, puff.matrix);
      }
    });
    clouds.instanceMatrix.needsUpdate = true;
    for (let i = 0; i < 12; i++) {
      const k = i % 4,
        lat = 40 - 33 * Math.floor(i / 4) + k * 1.2,
        lon = Math.floor(i / 4) * 120 + t * 3 + Math.abs(k - 1.5) * 1.5;
      const frame = localFrame(lat, lon),
        center = llv(lat, lon, 1.084);
      for (let j = 0; j < 6; j++) {
        const p = vertex
          .set(
            j % 3 === 0 ? 0.007 : -0.006,
            j % 3 === 1 ? (j < 3 ? 0.019 : -0.019) : 0,
            j % 3 === 1 ? 0.012 * Math.sin(t * 7 + i) : 0,
          )
          .applyQuaternion(frame)
          .add(center);
        verts.setXYZ(6 * i + j, p.x, p.y, p.z);
      }
    }
    verts.needsUpdate = true;
  };
}

// A flag is loaded on demand for places without a dedicated model.
function createFlag(host) {
  const pivot = new T.Group(),
    staff = new T.Group();
  host.add(pivot);
  pivot.add(staff);
  staff.rotation.x = 0.95;
  staff.add(
    new T.Mesh(
      new T.CylinderGeometry(0.0015, 0.0015, 0.053, 6).translate(0, 0.026, 0),
      new T.MeshBasicMaterial({ color: 0x674929 }),
    ),
  );
  const cloth = new T.PlaneGeometry(0.047, 0.03, 12, 3).translate(0.024, 0.015, 0);
  const mat = new T.MeshBasicMaterial({ side: T.DoubleSide, transparent: true });
  const fabric = new T.Mesh(cloth, mat);
  // Raise only the fabric above nearby treetops, keeping its foot on the pin.
  fabric.rotation.x = -0.95;
  fabric.position.set(0, 0.051, 0);
  staff.add(fabric);
  let active = null;
  pivot.visible = false;
  return (m, anchor, r, t) => {
    if (active !== m) {
      active = m;
      pivot.visible = false;
      mat.map?.dispose();
      mat.map = null;
      if (!m || !anchor) return;
      pivot.position.copy(llv(anchor.lat, anchor.lon));
      pivot.quaternion.copy(localFrame(anchor.lat, anchor.lon));
      // Some WebViews cannot upload an SVG with only a viewBox directly
      // to WebGL. Rasterize the local file at a known size first.
      const image = new Image(192, 128);
      image.onload = () => {
        if (active !== m) return;
        const canvas = document.createElement('canvas');
        canvas.width = 192;
        canvas.height = 128;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
        mat.map = new T.CanvasTexture(canvas);
        mat.map.encoding = T.sRGBEncoding;
        mat.needsUpdate = true;
        pivot.visible = true;
      };
      image.src = flagSrc(m.cca2);
    }
    if (!pivot.visible) return;
    pivot.position.setLength(r);
    const p = cloth.attributes.position;
    for (let i = 0; i < p.count; i++)
      p.setZ(
        i,
        0.006 * cloth.attributes.uv.getX(i) * Math.sin(t * 5 - p.getX(i) * 155 + p.getY(i) * 24),
      );
    p.needsUpdate = true;
  };
}

export function createScenery({ getSurfaceRadius, lowPower }) {
  const group = new T.Group(),
    land = new T.Group();
  group.add(land);
  group.name = 'scenery';
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  let animate, traffic, flag, lastRadius, lastSelection;
  async function load() {
    const features = new Map();
    for (const f of db.features) {
      const m = db.metaByNum.get(String(f.id).padStart(3, '0'));
      if (m) features.set(m.cca3, f);
    }
    landDecor(land, features, lowPower);
    animate = createWildlife(group, features, lowPower);
    traffic = marineTraffic(group);
    flag = createFlag(group);
  }
  function update(t, selected, anchor) {
    if (!animate) return;
    const r = getSurfaceRadius();
    if (reduced.matches && lastRadius === r && lastSelection === selected) return;
    if (reduced.matches) t = 0;
    lastRadius = r;
    lastSelection = selected;
    land.scale.setScalar(r);
    animate(t, r, selected);
    traffic(t);
    flag(selected && !habitats[selected] ? db.metaBy3.get(selected) : null, anchor, r, t);
  }
  return { group, load, update };
}
