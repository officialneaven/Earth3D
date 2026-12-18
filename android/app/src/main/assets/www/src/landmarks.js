// Static landmark scenes from the local model folder. Each scene is merged by
// material to keep draw calls low, anchored at its feet on the globe, and
// supports either land or ocean placement.
import * as THREE from '../vendor/three.module.js';
import { GLTFLoader } from '../vendor/GLTFLoader.js';
import { BufferGeometryUtils } from '../vendor/BufferGeometryUtils.js';
import { llv, localFrame, featureContains } from './geo.js';
import { db } from './data.js';
import { loadModelManifest } from './model-library.js';

const MODELS_URL = new URL('../data/models.json', import.meta.url).href;
const OCEAN_R = 0.9975;

function materialKey(material) {
  return material?.uuid || 'default';
}

function bakeGeometry(mesh, invRoot) {
  const geometry = mesh.geometry.clone();
  const matrix = new THREE.Matrix4().multiplyMatrices(invRoot, mesh.matrixWorld);
  geometry.applyMatrix4(matrix);
  if (!geometry.attributes.normal) geometry.computeVertexNormals();
  return geometry;
}

function mergeStaticScene(scene, entry) {
  scene.updateMatrixWorld(true);
  const invRoot = new THREE.Matrix4().copy(scene.matrixWorld).invert();
  const skip = new Set(entry.skipMaterials || []);
  const buckets = new Map();
  scene.traverse((mesh) => {
    if (!mesh.isMesh || mesh.isSkinnedMesh) return;
    const material = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
    if (!material || skip.has(material.name)) return;
    if (entry.id === 'island' && material.name === 'mat11') {
      material.color.setHex(0xf4c96e).convertSRGBToLinear();
    }
    if (entry.id === 'island' && material.name === 'mat15')
      material.color.setHex(0x93816c).convertSRGBToLinear();
    if (mesh.geometry.attributes.color) {
      material.vertexColors = true;
      material.metalness = 0;
      material.roughness = 1;
    }
    const key = materialKey(material);
    if (!buckets.has(key)) buckets.set(key, { material, geometries: [] });
    buckets.get(key).geometries.push(bakeGeometry(mesh, invRoot));
  });

  const root = new THREE.Group();
  for (const { material, geometries } of buckets.values()) {
    if (geometries.length > 1) {
      const prepared = geometries.map((geometry) => {
        const g = geometry.index ? geometry.toNonIndexed() : geometry.clone();
        for (const name of Object.keys(g.attributes)) {
          if (!['position', 'normal', 'uv'].includes(name)) g.deleteAttribute(name);
        }
        if (!g.attributes.normal) g.computeVertexNormals();
        if (!g.attributes.uv) {
          g.setAttribute(
            'uv',
            new THREE.Float32BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2),
          );
        }
        return g;
      });
      const merged = BufferGeometryUtils.mergeBufferGeometries(prepared, false);
      if (merged) {
        root.add(new THREE.Mesh(merged, material));
        for (const geometry of geometries) geometry.dispose();
        continue;
      }
    }
    for (const geometry of geometries) root.add(new THREE.Mesh(geometry, material));
  }
  return root;
}

function normalizeTemplate(gltf, entry) {
  const source = gltf.scene;
  source.updateMatrixWorld(true);
  const animated = (gltf.animations || []).length > 0;
  const content = animated ? source : mergeStaticScene(source, entry);
  const box = new THREE.Box3().setFromObject(content);
  const center = box.getCenter(new THREE.Vector3());
  const wrapper = new THREE.Group();
  const inner = new THREE.Group();
  inner.position.set(-center.x, -box.min.y, -center.z);
  inner.add(content);
  wrapper.add(inner);
  return { root: wrapper, clips: gltf.animations || [] };
}

export function createLandmarks(host, { getSurfaceRadius, sampleGround, lowPower } = {}) {
  const props = [];
  const flow = { value: 0 };
  // Only the blue water vertices receive moving highlights. All waterfalls
  // share the same shader and clock, including when motion is reduced.
  function animateFalls(root) {
    root.traverse(mesh => {
      if (!mesh.isMesh) return;
      mesh.material.onBeforeCompile = shader => {
        shader.uniforms.flow = flow;
        shader.vertexShader = 'uniform float flow;\n' + shader.vertexShader.replace(
          '#include <color_vertex>',
          `#include <color_vertex>
          if (color.b - color.r > 0.13) {
            float ripple = sin(34.0 * position.y + 6.0 * flow + position.x * 11.0);
            vColor.rgb = mix(vColor.rgb * vec3(.45,.84,.99), vec3(.88,1.,1.), .32 + .30 * ripple);
          }`,
        );
      };
    });
  }
  let lastT = null;
  const worldPos = new THREE.Vector3();
  const toCamera = new THREE.Vector3();
  const normal = new THREE.Vector3();

  function featureFor(iso) {
    return db.features.find((feature) => {
      const meta = db.metaByNum.get(String(feature.id).padStart(3, '0'));
      return meta?.cca3 === iso;
    });
  }

  async function load() {
    let manifest;
    try {
      manifest = await loadModelManifest();
    } catch (error) {
      console.warn('[landmark] manifest failed: ' + (error?.message || error));
      return;
    }
    const entries = manifest.landmarkModels || {};
    const templates = new Map();
    for (const spec of manifest.landmarks || []) {
      try {
        if (spec.iso && !spec.ocean) {
          const feature = featureFor(spec.iso);
          if (!feature || !featureContains(feature, spec.lon, spec.lat)) {
            throw new Error('placement is outside ' + spec.iso);
          }
        }
        if (spec.ocean && db.features.some((f) => featureContains(f, spec.lon, spec.lat))) {
          throw new Error('ocean placement is on land');
        }
        const ratio = spec.ocean ? 1 : sampleGround(spec.iso, spec.lat, spec.lon);
        if (!ratio) throw new Error('no surface below landmark');
        const entry = entries[spec.model];
        if (!entry) throw new Error('unknown landmark model ' + spec.model);
        if (!templates.has(spec.model)) {
          const url = new URL(entry.file, MODELS_URL).href;
          const gltf = await new GLTFLoader().loadAsync(url);
          const template = normalizeTemplate(gltf, entry);
          if (spec.model === 'falls') animateFalls(template.root);
          templates.set(spec.model, template);
        }
        const template = templates.get(spec.model);
        const content = template.root.clone(true);

        const anchor = new THREE.Group();
        const heading = new THREE.Group();
        const tilt = new THREE.Group();
        anchor.name = 'landmark-' + spec.id;
        anchor.add(heading);
        heading.add(tilt);
        tilt.add(content);
        heading.rotation.z = spec.yaw || 0;
        tilt.rotation.x = Math.PI / 2;
        const radius = (spec.ocean ? OCEAN_R : getSurfaceRadius() * ratio) - spec.depth;
        anchor.position.copy(llv(spec.lat, spec.lon, radius));
        anchor.quaternion.copy(localFrame(spec.lat, spec.lon));
        const width = spec.scale * (spec.width ?? 1);
        anchor.scale.set(width, width, spec.scale);
        host.add(anchor);

        let mixer = null;
        if (template.clips.length) {
          mixer = new THREE.AnimationMixer(content);
          for (const clip of template.clips) mixer.clipAction(clip).play();
        }
        props.push({ spec, entry, anchor, content, mixer, ratio });
      } catch (error) {
        console.warn(`[landmark] ${spec.id} failed: ${error?.message || error?.type || error}`);
      }
    }
  }

  function update(t, view) {
    const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const dt = lastT == null || reduced ? 0 : Math.min(0.05, Math.max(0, t - lastT));
    lastT = t;
    flow.value += dt;
    const focal = view?.camera ? view.height / (2 * Math.tan(view.camera.fov * Math.PI / 360)) : 0;
    for (const prop of props) {
      if (!prop.spec.ocean) prop.anchor.position.setLength(getSurfaceRadius() * prop.ratio - prop.spec.depth);
      if (view?.camera) {
        prop.anchor.getWorldPosition(worldPos);
        normal.copy(worldPos).normalize();
        toCamera.copy(view.camera.position).sub(worldPos);
        const show = !prop.spec.site || prop.spec.scale * focal > (lowPower ? 6 : 2) * toCamera.length();
        prop.anchor.visible = show && normal.dot(toCamera) > -0.02;
      }
      if (prop.mixer && prop.anchor.visible) prop.mixer.update(dt);
    }
  }

  return {
    load,
    update,
    get props() {
      return props;
    },
  };
}
