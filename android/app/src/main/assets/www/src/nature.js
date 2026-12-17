import * as T from '../vendor/three.module.js';
import { GLTFLoader } from '../vendor/GLTFLoader.js';
import { localFrame, llv } from './geo.js';

const url = (path) => new URL(path, import.meta.url).href;

// Ratios are intersections with the same country triangles on full, mobile
// and low-power maps. Only the radius changes when relief is toggled.
export async function loadNature(host, { getSurfaceRadius, mapLevel, lowPower }) {
  const [glb, rows] = await Promise.all([
    new GLTFLoader().loadAsync(url('../assets/models/nature.glb')),
    fetch(url('../data/nature.json')).then((r) => r.json()),
  ]);
  const base = new T.MeshLambertMaterial({ vertexColors: true, side: T.DoubleSide });
  const batches = [];
  const lods = new Map();
  function batchFor(source, capacity) {
    if (lods.has(source)) return lods.get(source);
    const material = source.material.map ? base.clone() : base;
    if (source.material.map) {
      material.map = source.material.map;
      material.alphaTest = 0.3;
      // Write opaque cutouts over the transparent WebGL canvas.
      material.onBeforeCompile = (shader) => {
        shader.fragmentShader = shader.fragmentShader.replace(
          '#include <alphatest_fragment>',
          '#include <alphatest_fragment>\ndiffuseColor.a = 1.0;',
        );
      };
    }
    const geometry = source.geometry.toNonIndexed();
    geometry.computeVertexNormals();
    const batch = new T.InstancedMesh(geometry, material, capacity);
    batch.name = 'nature-' + source.name;
    batch.frustumCulled = false;
    batch.instanceMatrix.setUsage(T.DynamicDrawUsage);
    batch.count = 0;
    host.add(batch);
    lods.set(source, batch);
    return batch;
  }
  const dummy = new T.Object3D();
  for (const model of glb.scene.children) {
    const items = [];
    for (const row of rows) {
      const [name, , lat, lon, height, width, yaw] = row;
      if (name !== model.name) continue;
      const terrain = /^(peak|ridge|sandstone|granite|bush|cactus)$/.test(name);
      const depth = height * (terrain ? 0.16 : 0.05);
      dummy.quaternion.copy(localFrame(lat, lon));
      dummy.rotateX(Math.PI / 2);
      dummy.rotateY(yaw);
      dummy.scale.set(height * width, height, height * width);
      dummy.updateMatrix();
      items.push({
        unit: llv(lat, lon),
        ratio: row[7 + mapLevel],
        depth,
        height,
        transform: dummy.matrix.clone(),
      });
    }
    if (!items.length) continue;
    const family = model.name.match(/^(pine|spruce|canopy|oak|palm|bush)/)?.[1];
    const lite = family && glb.scene.getObjectByName((family === 'pine' ? 'spruce' : family) + 'Lite');
    const batch = batchFor(model, items.length);
    // A single far batch may serve several related species.
    const far = lite ? batchFor(lite, rows.length) : batch;
    const ratio = lite ? Math.min(1, model.userData.radius / lite.userData.radius) : 1;
    for (const item of items) {
      item.farTransform = item.transform.clone().scale(new T.Vector3(ratio, 1, ratio));
    }
    batches.push({ batch, far, items });
  }
  const cameraLocal = new T.Vector3(),
    pos = new T.Vector3();
  const previous = new T.Matrix4(),
    projection = new T.Matrix4();
  const frustum = new T.Frustum(),
    sphere = new T.Sphere();
  let lastRadius = 0;
  return function update(view) {
    const radius = getSurfaceRadius();
    host.worldToLocal(cameraLocal.copy(view.camera.position));
    view.camera.updateMatrixWorld();
    projection
      .multiplyMatrices(view.camera.projectionMatrix, view.camera.matrixWorldInverse)
      .multiply(host.matrixWorld);
    if (lastRadius === radius && previous.equals(projection)) return;
    previous.copy(projection);
    frustum.setFromProjectionMatrix(projection);
    lastRadius = radius;
    const distance = cameraLocal.length();
    const threshold = lowPower ? 0.005 : 0.0022;
    const focal = view.height / (2 * Math.tan((view.camera.fov * Math.PI) / 360));
    for (const batch of lods.values()) batch.count = 0;
    for (const { batch, far, items } of batches) {
      for (const item of items) {
        // Allow silhouettes on the horizon. Never grow the scale on zoom.
        if (cameraLocal.dot(item.unit) < 1 - distance * Math.sqrt(2 * item.height)) continue;
        if (item.height < threshold * (distance - 1)) continue;
        pos.copy(item.unit).multiplyScalar(radius * item.ratio - item.depth);
        sphere.center.copy(pos).addScaledVector(item.unit, 0.5 * item.height);
        sphere.radius = item.height * 1.15;
        if (!frustum.intersectsSphere(sphere)) continue;
        const pixels = (item.height * focal) / cameraLocal.distanceTo(pos);
        const small = pixels < (lowPower ? 32 : 14);
        const dest = small ? far : batch;
        const transform = small ? item.farTransform : item.transform;
        dest.setMatrixAt(dest.count++, transform.setPosition(pos));
      }
    }
    for (const batch of lods.values()) {
      batch.visible = batch.count > 0;
      if (batch.visible) {
        batch.instanceMatrix.updateRange.count = batch.count * 16;
        batch.instanceMatrix.needsUpdate = true;
      }
    }
  };
}
