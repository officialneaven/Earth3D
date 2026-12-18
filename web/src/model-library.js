// Shared GLB loading. All paths resolve from web/src so the app works under
// GitHub Pages subpaths and the Android WebView asset loader.
import * as T from '../vendor/three.module.js';
import { GLTFLoader } from '../vendor/GLTFLoader.js';
import { clone as cloneSkinned } from '../vendor/SkeletonUtils.js';

const MODELS_URL = new URL('../data/models.json', import.meta.url).href;
let manifestPromise = null;

export function loadModelManifest() {
  if (!manifestPromise) {
    // Revalidate once per page load so returning visitors see new placements.
    // Concurrent loaders still share this promise and unchanged GLBs stay cached.
    manifestPromise = fetch(MODELS_URL, { cache: 'no-cache' })
      .then((res) => {
        if (!res.ok) throw new Error('models.json HTTP ' + res.status);
        return res.json();
      })
      .catch((error) => {
        manifestPromise = null;
        throw error;
      });
  }
  return manifestPromise;
}

function collectLods(scene, entry) {
  const lods = {};
  if (!entry.lodMeshes) return lods;
  scene.traverse((object) => {
    if (!object.isMesh) return;
    for (const [key, name] of Object.entries(entry.lodMeshes || {})) {
      if (object.name === name) lods[key] = object;
    }
  });
  return lods;
}

export function createModelLibrary() {
  const cache = new Map();

  async function load(id) {
    if (cache.has(id)) return cache.get(id);
    const task = (async () => {
      const manifest = await loadModelManifest();
      const entry = manifest.models?.[id];
      if (!entry) throw new Error('Unknown model ID ' + id);
      const url = new URL(entry.file, MODELS_URL).href;
      const gltf = await new GLTFLoader().loadAsync(url);
      gltf.scene.traverse((object) => {
        if (object.isMesh) object.frustumCulled = false;
      });
      const lods = collectLods(gltf.scene, entry);
      if (entry.lodMeshes) {
        for (const key of ['lod0', 'lod1']) {
          if (!lods[key]) throw new Error(`Model ${id} is missing LOD mesh ${entry.lodMeshes[key] || key}`);
        }
      }
      return { entry, scene: gltf.scene, animations: gltf.animations, lods };
    })();
    cache.set(id, task);
    task.catch(() => cache.delete(id));
    return task;
  }

  // One independent skeleton and mixer root per actor. Geometry, materials and
  // textures stay shared with the cached template until clear().
  function instantiate(loaded) {
    const scene = cloneSkinned(loaded.scene);
    scene.traverse((object) => {
      if (object.isMesh) object.frustumCulled = false;
    });
    const lods = collectLods(scene, loaded.entry);
    return { scene, lods };
  }

  // Call only after every actor that uses these models has been released.
  async function clear() {
    const tasks = [...cache.values()];
    cache.clear();
    const loaded = (await Promise.all(tasks.map((task) => task.catch(() => null)))).filter(Boolean);
    const textures = new Set();
    for (const item of loaded) {
      item.scene.traverse((object) => {
        if (!object.isMesh) return;
        object.geometry?.dispose();
        const materials = Array.isArray(object.material) ? object.material : [object.material];
        for (const material of materials) {
          if (!material) continue;
          for (const value of Object.values(material)) {
            if (value?.isTexture) textures.add(value);
          }
          material.dispose();
        }
      });
    }
    for (const texture of textures) texture.dispose();
  }

  return { load, instantiate, clear };
}
