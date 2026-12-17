import * as THREE from '../vendor/three.module.js';
import { GLTFLoader } from '../vendor/GLTFLoader.js';
import { db } from './data.js';
import { createModelActors } from './model-actors.js';
import { createLandmarks } from './landmarks.js';
import { loadTraffic } from './traffic.js';
import { loadNature } from './nature.js';

const GLB_URL = new URL('./earth-cartoon.glb', import.meta.url).href;
const ORBIT_RE = /^(avion|nube|Icosphere)/i;

export function movePacificRig(scene) {
  const rig = scene.getObjectByName('Armature002');
  if (!rig) return;
  const holder = new THREE.Group();
  holder.rotation.y = (55 * Math.PI) / 180;
  holder.add(rig);
  scene.add(holder);
}

export function createScenery(options) {
  const group = new THREE.Group();
  group.name = 'scenery';
  let mixer, models, landmarks, updateNature, updateTraffic, lastT;
  const orbit = [];

  async function loadLegacy() {
    const { scene, animations } = await new GLTFLoader().loadAsync(GLB_URL);
    // arbol, edificio and both barco meshes contain objects baked across the
    // entire cartoon planet, including buildings and floating cargo blocks.
    // Keep only the original aircraft, clouds and animated whale rigs.
    for (const node of [...scene.children]) {
      if (ORBIT_RE.test(node.name)) {
        node.userData.orbit = true;
        orbit.push(node);
      } else if (/^Armature/i.test(node.name)) {
        node.traverse((o) => {
          if (o.isSkinnedMesh) {
            o.material = new THREE.MeshLambertMaterial({ color: 0x297bac, side: THREE.DoubleSide });
            o.frustumCulled = false;
          }
        });
      } else scene.remove(node);
    }
    // Rotate the whole diving rig (including position tracks) away from
    // Papua New Guinea into open South Pacific water.
    movePacificRig(scene);
    group.add(scene);
    mixer = new THREE.AnimationMixer(scene);
    for (const clip of animations) {
      clip.tracks = clip.tracks.filter((track) =>
        scene.getObjectByName(THREE.PropertyBinding.parseTrackName(track.name).nodeName),
      );
      if (clip.tracks.length) mixer.clipAction(clip).play();
    }
  }

  async function load() {
    const features = new Map();
    for (const f of db.features) {
      const m = db.metaByNum.get(String(f.id).padStart(3, '0'));
      if (m) features.set(m.cca3, f);
    }
    landmarks = createLandmarks(group, options);
    models = createModelActors(group, features, options);
    const jobs = [
      loadLegacy(),
      landmarks.load(),
      models.load(),
      loadTraffic(group).then((update) => {
        updateTraffic = update;
      }),
      loadNature(group, options).then((update) => {
        updateNature = update;
      }),
    ];
    for (const job of await Promise.allSettled(jobs)) {
      if (job.status === 'rejected') console.warn('[scenery]', job.reason);
    }
    return group;
  }

  function update(t, selected, anchor, view) {
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const dt = lastT == null || reduced ? 0 : Math.min(0.05, Math.max(0, t - lastT));
    lastT = t;
    mixer?.update(dt);
    for (const node of orbit) node.visible = view.camera.position.length() >= 2.8;
    updateNature?.(view);
    updateTraffic?.(dt, view);
    landmarks?.update(t, view);
    models?.update(t, options.getSurfaceRadius(), view);
  }

  return {
    group,
    load,
    update,
    get models() {
      return models;
    },
    get landmarks() {
      return landmarks;
    },
  };
}
