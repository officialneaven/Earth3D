// Animated GLB actors on the globe. Only one LOD mesh is visible per actor.
// Positions use the same localFrame as trees and the built-in wildlife:
// +X east, +Y north, +Z outward from the surface.
import * as T from '../vendor/three.module.js';
import { llv, localFrame, featureContains } from './geo.js';
import { createModelLibrary, loadModelManifest } from './model-library.js';

export const PATROL_PERIOD = 10;
export const OWL_PERIOD = 10;
export const CAT_PERIOD = 10;
export const FLIGHT_ALTITUDE = 0.012;
export const LOD_FAR_PX = 36;
export const LOD_NEAR_PX = 52;
const TAU = Math.PI * 2;

export function lodForPixelSize(pixels, current = 1) {
  if (pixels < LOD_FAR_PX) return 1;
  if (pixels > LOD_NEAR_PX) return 0;
  return current;
}

const clamp01 = (x) => Math.min(1, Math.max(0, x));
const smooth = (x) => {
  const k = clamp01(x);
  return k * k * (3 - 2 * k);
};
const wrap = (phase, period) => ((phase % period) + period) % period;

// 10-second test loop: idle 2 s, walk 4 s, turn 1 s, run back 3 s.
export function patrolPose(phase) {
  const p = wrap(phase, PATROL_PERIOD);
  if (p < 2) {
    const k = Math.min(1, p / 1.2);
    return { u: 0, yaw: Math.PI * (1 - smooth(k)), clip: 'idle' };
  }
  if (p < 6) return { u: (p - 2) / 4, yaw: 0, clip: 'walk' };
  if (p < 7) return { u: 1, yaw: Math.PI * smooth(p - 6), clip: 'idle' };
  return { u: 1 - (p - 7) / 3, yaw: Math.PI, clip: 'run' };
}

// Closed Catmull-Rom loop. Returns position and heading yaw for the tangent.
// yaw 0 faces south, PI/2 faces east, PI faces north.
export function sampleClosedRoute(points, u) {
  const n = points.length;
  if (!n) return { lat: 0, lon: 0, yaw: 0 };
  if (n === 1) return { lat: points[0][0], lon: points[0][1], yaw: 0 };
  const x = wrap(u, 1) * n;
  const i = Math.floor(x);
  const t = x - i;
  const p0 = points[(i - 1 + n) % n];
  const p1 = points[i % n];
  const p2 = points[(i + 1) % n];
  const p3 = points[(i + 2) % n];
  const value = (a, b, c, d) =>
    0.5 * (2 * b + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (-a + 3 * b - 3 * c + d) * t * t * t);
  const slope = (a, b, c, d) =>
    0.5 * (-a + c + 2 * (2 * a - 5 * b + 4 * c - d) * t + 3 * (-a + 3 * b - 3 * c + d) * t * t);
  const lat = value(p0[0], p1[0], p2[0], p3[0]);
  const lon = value(p0[1], p1[1], p2[1], p3[1]);
  const east = slope(p0[1], p1[1], p2[1], p3[1]) * Math.cos((lat * Math.PI) / 180);
  const north = slope(p0[0], p1[0], p2[0], p3[0]);
  return { lat, lon, yaw: Math.atan2(east, -north) };
}

// 10-second owl loop: perch 2 s, take off 1 s, full loop 5 s, land 1 s, rest 1 s.
export function owlPose(phase) {
  const p = wrap(phase, OWL_PERIOD);
  if (p < 2) return { u: 0, altitude: 0, clip: 'idle' };
  if (p < 9) {
    const altitude = FLIGHT_ALTITUDE * smooth(clamp01((p - 2) / 1)) * (1 - smooth(clamp01((p - 8) / 1)));
    return { u: (p - 2) / 7, altitude, clip: 'fly' };
  }
  return { u: 0, altitude: 0, clip: 'idle' };
}

// 10-second cat loop: walk once around a closed loop for 3 s, stop 1 s,
// sit 2.5 s, look around 3.5 s. Position stays fixed after the walk.
export function catPose(phase) {
  const p = wrap(phase, CAT_PERIOD);
  if (p < 3) return { u: p / 3, clip: 'walk', yawOffset: 0 };
  if (p < 4) return { u: 0, clip: 'idle', yawOffset: 0 };
  if (p < 6.5) return { u: 0, clip: 'sit', yawOffset: 0 };
  return { u: 0, clip: 'idleAlt', yawOffset: 0.5 * Math.sin(((p - 6.5) / 3.5) * TAU) };
}

function setClip(actor, name, fade = 0.2) {
  if (actor.clip === name) return;
  const next = actor.actions[name];
  if (!next) return;
  const previous = actor.actions[actor.clip];
  next.reset().setEffectiveWeight(1).play();
  if (previous && previous !== next) next.crossFadeFrom(previous, fade, false);
  actor.clip = name;
}

function disposeActor(actor) {
  for (const action of Object.values(actor.actions)) action.stop();
  actor.mixer.stopAllAction();
  actor.mixer.uncacheRoot(actor.scene);
  actor.visible = false;
  actor.scene.visible = false;
  actor.anchor.removeFromParent();
}

export function createModelActors(host, features, { sampleGround }) {
  const library = createModelLibrary();
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const actors = [];
  const failed = new Set();
  let lastT = null;
  const worldPos = new T.Vector3();
  const toCamera = new T.Vector3();
  const normal = new T.Vector3();

  // Sample a small set of actual sole vertices after the skeleton has been
  // posed. Bind-pose bounds are wrong for the imported walking elephant.
  const plane = new T.Vector3(), radial = new T.Vector3();
  const v = new T.Vector3(), inverse = new T.Matrix4(), local = new T.Matrix4();
  const soles = new WeakMap();
  function groundActor(actor, radius, altitude) {
    const { anchor, scene, spec } = actor;
    anchor.updateWorldMatrix(true, false);
    anchor.updateMatrixWorld(true);
    inverse.copy(host.matrixWorld).invert();
    radial.copy(anchor.position).normalize();
    let clearance = Infinity;
    scene.traverseVisible(mesh => {
      if (!mesh.isSkinnedMesh) return;
      local.multiplyMatrices(inverse, mesh.matrixWorld);
      let indices = soles.get(mesh);
      if (!indices) {
        const heights = [];
        for (let i = 0; i < mesh.geometry.attributes.position.count; i++) {
          mesh.boneTransform(i, v).applyMatrix4(local);
          heights.push({ i, y: v.dot(radial) });
        }
        heights.sort((a, b) => a.y - b.y);
        indices = heights.slice(0, 96).map(h => h.i);
        soles.set(mesh, indices);
      }
      for (const index of indices) {
        mesh.boneTransform(index, v).applyMatrix4(local).sub(anchor.position);
        clearance = Math.min(clearance, v.dot(plane));
      }
    });
    if (Number.isFinite(clearance)) {
      // A small overlap covers seams when the feet span adjacent triangles.
      const inset = spec.scale * actor.entry.height * .008;
      anchor.position.setLength(radius + altitude - (clearance + inset) / plane.dot(radial));
    }
  }

  function buildActor(spec, entry, loaded) {
    const clips = {};
    for (const [key, name] of Object.entries(entry.clips || {})) {
      const clip = T.AnimationClip.findByName(loaded.animations, name);
      if (!clip) throw new Error(`Model ${spec.model} is missing clip ${name || key}`);
      clips[key] = clip;
      // The imported elephant walks several body lengths in its idle clip.
      // Retain its turning motion, compress only the horizontal travel.
      if (spec.rootMotion) {
        const { bone, axis, factor } = spec.rootMotion;
        const copy = clip.clone();
        const track = copy.tracks.find(t => t.name.endsWith(bone + '.position'));
        if (!track) throw new Error('missing root motion track ' + bone);
        for (let k = axis; k < track.values.length; k += 3) track.values[k] *= factor;
        clips[key] = copy;
      }
    }
    if (!clips.idle) throw new Error(`Model ${spec.model} has no idle clip`);

    // Validate the rig before an independent copy is added to the scene.
    const singleLod = !!entry.singleLod || !entry.lodMeshes;
    const { scene, lods } = library.instantiate(loaded);
    if (!singleLod) {
      for (const key of ['lod0', 'lod1']) {
        if (!lods[key]) throw new Error(`Model ${spec.model} clone is missing ${key}`);
      }
    }
    const mixer = new T.AnimationMixer(scene);
    const actions = {};
    for (const [key, clip] of Object.entries(clips)) actions[key] = mixer.clipAction(clip);
    for (const [key, scale] of Object.entries(spec.clipTimeScale || {})) {
      if (actions[key]) actions[key].setEffectiveTimeScale(scale);
    }

    const anchor = new T.Group();
    anchor.name = 'actor-' + spec.id;
    const heading = new T.Group();
    const tilt = new T.Group();
    anchor.add(heading);
    heading.add(tilt);
    tilt.add(scene);
    // Model +Y (up) becomes outward surface normal; model +Z faces south at yaw 0.
    tilt.rotation.x = Math.PI / 2;
    host.add(anchor);

    if (!singleLod) {
      lods.lod0.visible = false;
      lods.lod1.visible = true;
    }

    const actor = {
      spec,
      entry,
      anchor,
      heading,
      scene,
      mixer,
      actions,
      lods,
      singleLod,
      clip: null,
      lod: singleLod ? 0 : 1,
      lodSwitches: 0,
      visible: true,
      phase: 0,
      pixels: 0,
      pose: { lat: spec.lat, lon: spec.lon, u: 0, altitude: 0, yaw: 0 },
    };
    actions.idle.reset().setEffectiveWeight(1).play();
    actor.clip = 'idle';
    mixer.update(0);
    return actor;
  }

  async function load() {
    let manifest;
    try {
      manifest = await loadModelManifest();
    } catch (error) {
      console.warn('[model] manifest failed: ' + (error?.message || error));
      return;
    }
    for (const spec of manifest.testActors || []) {
      try {
        const feature = features.get(spec.iso);
        if (!feature || !featureContains(feature, spec.lon, spec.lat)) {
          throw new Error('placement is outside ' + spec.iso);
        }
        for (const [lat, lon] of spec.route || []) {
          if (!featureContains(feature, lon, lat)) throw new Error('route point outside ' + spec.iso);
        }
        const loaded = await library.load(spec.model);
        actors.push(buildActor(spec, loaded.entry, loaded));
      } catch (error) {
        if (!failed.has(spec.id)) {
          failed.add(spec.id);
          const reason = error?.message || error?.type || String(error);
          console.warn(`[model] ${spec.id} failed: ${reason}`);
        }
      }
    }
  }

  function update(t, radius, view) {
    const dt = lastT == null || reduced.matches ? 0 : Math.min(0.05, Math.max(0, t - lastT));
    lastT = t;
    for (const actor of actors) {
      const { spec, entry } = actor;
      const pace = spec.pace || 1;
      const phase = reduced.matches ? (spec.reducedPhase ?? 1.5) : t * pace;
      actor.phase = phase;

      let pose;
      if (spec.behavior === 'ambient') pose = { u: 0, altitude: 0, yaw: 0, clip: 'idle' };
      else if (spec.behavior === 'flight') pose = owlPose(phase);
      else if (spec.behavior === 'poses') pose = catPose(phase);
      else pose = patrolPose(phase);

      let lat, lon, yaw;
      if (spec.behavior === 'flight' || spec.behavior === 'poses') {
        const onRoute = sampleClosedRoute(spec.route, pose.u);
        lat = onRoute.lat;
        lon = onRoute.lon;
        yaw = onRoute.yaw + (pose.yawOffset || 0);
      } else {
        const [start, end] = spec.route || [[spec.lat, spec.lon], [spec.lat, spec.lon]];
        lat = start[0] + (end[0] - start[0]) * pose.u;
        lon = start[1] + (end[1] - start[1]) * pose.u;
        yaw = pose.yaw;
      }
      const altitude = pose.altitude || 0;
      actor.pose.lat = lat;
      actor.pose.lon = lon;
      actor.pose.u = pose.u;
      actor.pose.altitude = altitude;
      actor.pose.yaw = yaw;

      const ratio = sampleGround(spec.iso, lat, lon, plane);
      if (!ratio) {
        actor.visible = actor.scene.visible = false;
        continue;
      }
      normal.copy(llv(lat, lon));
      actor.anchor.position.copy(normal).multiplyScalar(radius * ratio + altitude);
      actor.anchor.quaternion.copy(localFrame(lat, lon));
      actor.anchor.scale.setScalar(spec.scale);
      actor.heading.rotation.z = yaw + (spec.yaw || 0);

      // Hide actors that are behind the globe.
      actor.anchor.getWorldPosition(worldPos);
      const normalWorld = normal.copy(worldPos).normalize();
      toCamera.copy(view.camera.position).sub(worldPos);
      const visible = normalWorld.dot(toCamera) > -0.015;
      actor.visible = visible;
      actor.scene.visible = visible;
      if (!visible) continue;

      const distance = view.camera.position.distanceTo(worldPos);
      const halfFov = Math.tan((view.camera.fov * Math.PI) / 360);
      const pixels = (entry.height * spec.scale * view.height) / (2 * Math.max(0.1, distance) * halfFov);
      actor.pixels = pixels;
      if (!actor.singleLod) {
        const lod = lodForPixelSize(pixels, actor.lod);
        if (lod !== actor.lod) {
          actor.lod = lod;
          actor.lodSwitches++;
          actor.lods.lod0.visible = lod === 0;
          actor.lods.lod1.visible = lod === 1;
        }
      }
      setClip(actor, pose.clip);
      actor.mixer.update(dt * pace);
      // Airborne wing strokes must not pull the owl back to the ground.
      if (altitude < FLIGHT_ALTITUDE) {
        const airborne = altitude / FLIGHT_ALTITUDE;
        groundActor(actor, radius * ratio, altitude);
        if (airborne) actor.anchor.position.setLength(
          T.MathUtils.lerp(actor.anchor.position.length(), radius * ratio + altitude, airborne));
      }
    }
  }

  // Stop every mixer and remove the actors. Shared GLB resources are disposed
  // only here, after no actor references them.
  function release() {
    for (const actor of actors.splice(0)) disposeActor(actor);
    library.clear();
  }

  return { load, update, actors, release };
}
