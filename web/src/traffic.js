import * as T from '../vendor/three.module.js';
import { GLTFLoader } from '../vendor/GLTFLoader.js';
import { llv, localFrame } from './geo.js';

const TAU = 2 * Math.PI,
  DEG = Math.PI / 180;
const ocean = 0.9975;
const up = new T.Vector3(),
  forward = new T.Vector3(),
  right = new T.Vector3();
const basis = new T.Matrix4();

// A closed lane has a continuous tangent. Apply school offsets in angular
// units so that fish remain together at high latitudes and across ±180°.
export function marinePose(lane, u, member = 0) {
  const [, lat, lon, a, b, turn] = lane;
  const phase = u * TAU + member * 0.19;
  const x = (a + member * 0.42) * Math.cos(phase);
  const y = (b + member * 0.34) * Math.sin(phase);
  const dx = -(a + member * 0.42) * Math.sin(phase);
  const dy = (b + member * 0.34) * Math.cos(phase);
  const s = Math.sin(turn),
    c = Math.cos(turn);
  const la = lat + s * x + c * y;
  const lo = lon + (c * x - s * y) / Math.cos(lat * DEG);
  return {
    lat: la,
    lon: lo,
    yaw: Math.atan2(((c * dx - s * dy) * Math.cos(la * DEG)) / Math.cos(lat * DEG), -(s * dx + c * dy)),
  };
}

// Approximate airport coordinates, paired across the major regions. These
// are illustrative flights, not a feed of scheduled departures.
export const flights = [
  [21.22, 105.81, 1.36, 103.99],
  [13.69, 100.75, 35.55, 139.78],
  [39.51, 116.41, 22.31, 113.91],
  [28.56, 77.1, 25.25, 55.36],
  [25.25, 55.36, 30.12, 31.41],
  [30.12, 31.41, -1.32, 36.93],
  [-1.32, 36.93, -26.14, 28.25],
  [6.58, 3.32, 33.37, -7.59],
  [49.01, 2.55, 41.28, 28.75],
  [51.47, -0.46, 40.64, -73.78],
  [40.64, -73.78, 33.94, -118.41],
  [49.19, -123.18, 43.68, -79.63],
  [19.44, -99.07, 4.7, -74.15],
  [-12.02, -77.11, -23.43, -46.47],
  [-23.43, -46.47, 38.77, -9.13],
  [-33.95, 151.18, -37.01, 174.79],
  [-6.12, 106.65, -31.94, 115.97],
  [35.55, 139.78, 21.32, -157.92],
  [21.32, -157.92, 37.62, -122.38],
  [60.32, 24.96, 41.98, 12.24],
];

export async function loadTraffic(host) {
  const [glb, lanes] = await Promise.all([
    new GLTFLoader().loadAsync(new URL('../assets/models/traffic.glb', import.meta.url).href),
    fetch(new URL('../data/lanes.json', import.meta.url)).then((r) => r.json()),
  ]);
  const batches = new Map(),
    clock = { value: 0 };
  for (const source of glb.scene.children) {
    const name = source.name;
    const geometry = source.geometry.toNonIndexed();
    geometry.center();
    if (!['jet', 'dolphin'].includes(name)) geometry.rotateY(Math.PI / 2);
    geometry.computeBoundingBox();
    const size = geometry.boundingBox.getSize(new T.Vector3());
    const scale = 1 / size.z;
    geometry.scale(scale, scale, scale);
    geometry.computeVertexNormals();
    const material = new T.MeshLambertMaterial({ vertexColors: true, side: T.DoubleSide });
    if (name === 'tuna' || name === 'mackerel') {
      material.emissive.setHex(name === 'tuna' ? 0x643306 : 0x0d4952).convertSRGBToLinear();
    }
    if (['tuna', 'mackerel', 'dolphin'].includes(name)) {
      // Bend the rear body around the spine, leaving the head rigid.
      material.onBeforeCompile = (shader) => {
        shader.uniforms.swimTime = clock;
        shader.vertexShader =
          'uniform float swimTime;\n' +
          shader.vertexShader.replace(
            '#include <begin_vertex>',
            `#include <begin_vertex>
          float tail = smoothstep(-.1,.5,-position.z);
          float wave = sin(swimTime * 8. + position.z * 7. + instanceMatrix[3].x * 13.);
          transformed.${name === 'dolphin' ? 'y' : 'x'} += .115 * tail * wave;`,
          );
      };
      material.customProgramCacheKey = () => name;
    }
    const capacity = name === 'jet' ? flights.length : lanes.filter((l) => l[0] === name).length * 3;
    const batch = new T.InstancedMesh(geometry, material, capacity);
    batch.name = 'traffic-' + name;
    batch.count = 0;
    batch.frustumCulled = false;
    batch.instanceMatrix.setUsage(T.DynamicDrawUsage);
    host.add(batch);
    batches.set(name, batch);
  }
  const air = flights.map(([lat, lon, endLat, endLon], i) => {
    const start = llv(lat, lon),
      end = llv(endLat, endLon);
    return {
      start,
      axis: start.clone().cross(end).normalize(),
      arc: start.angleTo(end),
      offset: i * 0.618,
      duration: 14 + (i % 6) * 2.4,
    };
  });
  const dummy = new T.Object3D(),
    camera = new T.Vector3();
  const frustum = new T.Frustum(),
    vp = new T.Matrix4(),
    bounds = new T.Sphere();
  function emit(name, length) {
    bounds.center.copy(dummy.position);
    bounds.radius = length;
    if (!frustum.intersectsSphere(bounds)) return;
    dummy.scale.setScalar(length);
    dummy.updateMatrix();
    const batch = batches.get(name);
    batch.setMatrixAt(batch.count++, dummy.matrix);
  }

  return function update(dt, view) {
    clock.value += dt;
    const t = clock.value;
    for (const batch of batches.values()) batch.count = 0;
    host.worldToLocal(camera.copy(view.camera.position));
    vp.multiplyMatrices(view.camera.projectionMatrix, view.camera.matrixWorldInverse).multiply(
      host.matrixWorld,
    );
    frustum.setFromProjectionMatrix(vp);
    for (let i = 0; i < lanes.length; i++) {
      const lane = lanes[i],
        type = lane[0];
      const boat = type === 'boat' || type === 'sail';
      const school = type === 'tuna' || type === 'mackerel';
      const length = { boat: 0.037, sail: 0.048, dolphin: 0.033, tuna: 0.024, mackerel: 0.019 }[type];
      const u = (t / lane[6] + lane[7]) % 1;
      for (let j = 0; j < (school ? 3 : 1); j++) {
        const { lat, lon, yaw } = marinePose(lane, u, j);
        up.copy(llv(lat, lon));
        if (camera.dot(up) < 0.92) continue;
        dummy.quaternion.copy(localFrame(lat, lon));
        dummy.rotateX(Math.PI / 2);
        dummy.rotateY(yaw);
        // Waterline through the hull. A ballistic breach starts and ends
        // below the water so a fish never hangs in midair.
        let r;
        if (boat) {
          r = ocean + length * (type === 'sail' ? 0.245 : 0.093) + 0.00055 * Math.sin(t * 2 + i);
          dummy.rotateZ(0.052 * Math.sin(t * 1.4 + i));
          dummy.rotateX(0.034 * Math.cos(t * 2 + i));
        } else {
          const phase = (t / (school ? 4.6 : 3.7) + i * 0.397 + j * 0.083) % 1;
          const leap = Math.min(1, phase / (school ? 0.23 : 0.37));
          const lift = 4 * leap * (1 - leap);
          r = ocean + length * (0.013 + 0.072 * Math.sin(t * 2.3 + i + j) + lift * (school ? 0.55 : 0.86));
          if (leap < 1) dummy.rotateX((leap - 0.5) * 1.55 * Math.sin(leap * Math.PI));
          dummy.rotateZ(0.18 * Math.sin(t * 2.5 + j));
        }
        dummy.position.copy(up).multiplyScalar(r);
        emit(type, length * (1 - 0.085 * j));
      }
    }
    for (const path of air) {
      const cycle = (t / path.duration + path.offset) % 2;
      const u = cycle <= 1 ? cycle : 2 - cycle;
      up.copy(path.start).applyAxisAngle(path.axis, path.arc * u);
      const climb = Math.sin(u * Math.PI);
      forward.crossVectors(path.axis, up).multiplyScalar(cycle <= 1 ? 1 : -1);
      right.crossVectors(up, forward);
      dummy.quaternion.setFromRotationMatrix(basis.makeBasis(right, up, forward));
      dummy.rotateX((cycle <= 1 ? -1 : 1) * 0.16 * Math.cos(u * Math.PI));
      dummy.position.copy(up).multiplyScalar(1.014 + 0.094 * climb);
      const size =
        Math.min(0.061, 0.056 * camera.distanceTo(dummy.position)) * T.MathUtils.smoothstep(climb, 0, 0.28);
      if (size > 0.001 && camera.dot(up) > 0.4) emit('jet', size);
    }
    for (const batch of batches.values()) {
      batch.visible = batch.count > 0;
      if (batch.visible) batch.instanceMatrix.needsUpdate = true;
    }
  };
}
