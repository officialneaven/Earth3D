// Small articulated figures. Parts sharing the same geometry are submitted
// together, even when different animals move independently.
import * as T from '../vendor/three.module.js';
import { llv, localFrame, featureContains } from './geo.js';

export const habitats = {
  CHN: ['panda', 30.9, 103.2, 'Gấu trúc lớn'],
  VNM: ['egret', 20.45, 105.86, 'Cò trắng'],
  EGY: ['giza', 29.9792, 31.1342, 'Kim tự tháp Giza'],
  BRA: ['macaw', -16.5, -56.8, 'Vẹt đuôi dài xanh'],
  USA: ['eagle', 44.2, -92.4, 'Đại bàng đầu trắng'],
  AUS: ['kangaroo', -26, 137, 'Chuột túi'],
  CAN: ['bear', 57, -112, 'Gấu nâu'],
  RUS: ['bear', 57, 95, 'Gấu nâu'],
  THA: ['elephant', 15.5, 99.2, 'Voi châu Á'],
  KEN: ['elephant', -2.7, 38.4, 'Voi châu Phi'],
  BWA: ['elephant', -19, 24, 'Voi châu Phi'],
  IND: ['elephant', 20, 84.7, 'Voi châu Á'],
  ZAF: ['elephant', -24.9, 31.4, 'Voi châu Phi'],
  JPN: ['fuji', 35.36, 138.73, 'Núi Phú Sĩ'],
  FRA: ['tower', 48.8584, 2.2945, 'Tháp Eiffel'],
  NLD: ['mill', 51.89, 4.64, 'Cối xay gió'],
  MEX: ['monarch', 19.6, -100.3, 'Bướm vua'],
  ARG: ['penguin', -47, -67, 'Chim cánh cụt'],
  ATA: ['penguin', -75, 40, 'Chim cánh cụt'],
  PER: ['macaw', -11, -70, 'Vẹt đuôi dài'],
  COL: ['macaw', 1, -72, 'Vẹt đuôi dài'],
  NZL: ['kiwi', -45.2, 168, 'Chim kiwi'],
};

const ink = 0x192338,
  cream = 0xfff9e7,
  gold = 0xffaf26,
  cocoa = 0x834324;
const sides = [-1, 1];
function joint(parent, x = 0, y = 0, z = 0) {
  const o = new T.Object3D();
  o.position.set(x, y, z);
  parent.add(o);
  return o;
}

export function createWildlife(host, features, lowPower) {
  const parts = new Map(),
    actors = [];
  const shapes = {
    ball: new T.SphereGeometry(1, lowPower ? 8 : 12, lowPower ? 6 : 8),
    block: new T.BoxGeometry(2, 2, 2),
    point: new T.ConeGeometry(1, 2, 8),
    pyramid: new T.ConeGeometry(1, 2, 4).rotateY(Math.PI / 4),
  };
  function part(kind) {
    return (parent, color, x, y, z, w, h, d, turn = 0) => {
      const o = joint(parent, x, y, z);
      o.scale.set(w, h, d);
      o.rotation.z = turn;
      if (!parts.has(kind)) parts.set(kind, []);
      parts.get(kind).push({ o, color: new T.Color(color).convertSRGBToLinear() });
      return o;
    };
  }
  const ball = part('ball'),
    block = part('block'),
    point = part('point'),
    pyramid = part('pyramid');
  function eyes(head, spacing, y, z, size = 0.049) {
    for (const s of sides) {
      ball(head, ink, s * spacing, y, z, size, size * 1.2, size);
      ball(
        head,
        0xffffff,
        s * spacing + 0.011,
        y + 0.017,
        z + size,
        size * 0.31,
        size * 0.31,
        size * 0.28,
      );
    }
  }

  function mammal(root, kind) {
    const panda = kind === 'panda',
      elephant = kind === 'elephant',
      roo = kind === 'kangaroo';
    const fur = elephant ? 0x8999ba : roo ? 0xd87a32 : panda ? cream : cocoa;
    const dark = panda ? ink : elephant ? 0x626f93 : 0x863e23;
    const body = joint(root, 0, 0.36);
    ball(body, fur, 0, 0, 0, 0.32, 0.34, 0.25);
    ball(body, cream, 0, -0.05, 0.115, 0.235, 0.255, 0.155);
    const head = joint(body, 0, 0.37, 0.04);
    const paws = [];
    for (const s of sides) {
      const arm = joint(body, 0.26 * s, 0.12, 0.04);
      ball(arm, panda ? ink : fur, 0, -0.135, 0.08, 0.091, 0.19, 0.095);
      paws.push(arm);
      ball(body, dark, s * 0.19, -0.25, 0.09, 0.145, 0.12, 0.17);
      ball(body, roo ? fur : dark, s * 0.19, -0.3, 0.19, 0.102, 0.062, roo ? 0.28 : 0.11);
      ball(
        head,
        dark,
        s * 0.267,
        elephant ? 0.02 : 0.244,
        -0.05,
        elephant ? 0.23 : 0.127,
        elephant ? 0.27 : roo ? 0.25 : 0.128,
        0.09,
        -s * 0.32,
      );
      if (roo || elephant)
        ball(
          head,
          0xffb39a,
          s * 0.28,
          elephant ? 0.02 : 0.25,
          0.01,
          elephant ? 0.15 : 0.06,
          elephant ? 0.17 : 0.17,
          0.05,
          -s * 0.32,
        );
    }
    ball(head, fur, 0, 0, 0, 0.354, 0.306, 0.26);
    if (panda) {
      for (const s of sides) ball(head, ink, s * 0.15, 0.01, 0.217, 0.094, 0.12, 0.048, s * 0.5);
      block(body, 0x33904b, -0.34, 0.02, 0.22, 0.018, 0.31, 0.017, 0.27);
      ball(body, 0x76cb40, -0.31, 0.28, 0.23, 0.11, 0.04, 0.04, 0.56);
    }
    eyes(head, 0.135, 0.017, 0.264);
    let trunk;
    if (elephant) {
      trunk = joint(head, 0, -0.06, 0.24);
      ball(trunk, fur, 0, -0.139, 0, 0.081, 0.21, 0.085);
      ball(trunk, fur, 0.04, -0.32, 0.03, 0.095, 0.06, 0.07, 0.45);
    } else {
      ball(head, cream, 0, -0.09, 0.235, 0.134, 0.094, 0.093);
      ball(head, ink, 0, -0.052, 0.324, 0.052, 0.034, 0.028);
      if (roo) point(body, fur, -0.39, -0.163, -0.08, 0.105, 0.36, 0.09, 1.45);
    }
    return (t) => {
      const hop = Math.max(0, Math.sin(t * 4));
      body.position.y = 0.36 + (roo ? 0.21 * hop : 0.018 * Math.sin(t * 3));
      body.position.z = roo ? 0.24 * hop : 0;
      body.position.x = (roo ? 0.16 : 0.045) * Math.sin(1.6 * t);
      head.rotation.z = 0.17 * Math.sin(2.4 * t);
      head.rotation.y = 0.25 * Math.sin(1.7 * t);
      paws[0].rotation.z = -0.38 + 0.28 * Math.cos(3 * t);
      paws[1].rotation.z = roo ? 0.4 + hop * 0.6 : 1.65 + 0.52 * Math.sin(5 * t);
      if (trunk) trunk.rotation.z = 0.66 * Math.sin(t * 3);
    };
  }

  function bird(root, kind) {
    const egret = kind === 'egret',
      eagle = kind === 'eagle',
      macaw = kind === 'macaw';
    const butterfly = kind === 'monarch',
      walking = kind === 'penguin' || kind === 'kiwi';
    const plumage = egret ? cream : macaw ? 0x176df5 : kind === 'penguin' || butterfly ? ink : 0x6b3925;
    const body = joint(root, 0, 0.44);
    const wings = [];
    ball(body, plumage, 0, 0, 0, butterfly ? 0.054 : 0.17, 0.304, 0.165);
    if (walking || macaw) ball(body, macaw ? gold : cream, 0, -0.04, 0.087, 0.15, 0.227, 0.11);
    if (egret) ball(body, cream, 0, 0.28, 0, 0.058, 0.24, 0.066);
    for (const s of sides) {
      const wing = joint(body, s * 0.09, 0.06);
      wings.push(wing);
      if (walking) {
        ball(wing, plumage, 0.109 * s, -0.076, 0, 0.076, 0.2, 0.067, 0.38 * s);
      } else {
        ball(wing, plumage, 0.247 * s, 0, 0, 0.32, 0.14, 0.065, 0.13 * s);
        for (let i = 0; i < 4; i++) {
          ball(
            wing,
            butterfly ? 0xff8021 : macaw ? 0x16369f : egret ? 0x939cb2 : ink,
            s * (0.57 - i * 0.085),
            0.068 - i * 0.06,
            0,
            0.177,
            0.052,
            0.038,
            s * (0.22 + i * 0.127),
          );
        }
        if (butterfly) {
          ball(wing, ink, 0.19 * s, 0.145, 0, 0.257, 0.205, 0.05, 0.6 * s);
          ball(wing, 0xff8021, 0.19 * s, 0.145, 0.04, 0.212, 0.155, 0.04, 0.6 * s);
          ball(wing, 0xffae25, 0.15 * s, -0.13, 0.05, 0.147, 0.122, 0.032);
        }
      }
      if (walking || egret)
        ball(body, walking ? gold : ink, 0.08 * s, -0.313, 0, 0.063, walking ? 0.046 : 0.18, 0.035);
    }
    if (!butterfly) {
      if (!walking && !egret)
        point(body, eagle ? cream : plumage, 0, -0.308, 0, 0.13, macaw ? 0.257 : 0.159, 0.072);
      const head = joint(body, 0, egret ? 0.46 : 0.262, 0.06);
      ball(head, eagle ? cream : plumage, 0, 0, 0, 0.17, 0.158, 0.159);
      if (macaw) ball(head, gold, 0, -0.03, 0.11, 0.154, 0.101, 0.057);
      eyes(head, 0.077, 0.018, 0.144, 0.031);
      point(
        head,
        macaw ? ink : gold,
        0,
        -0.063,
        0.189,
        0.062,
        egret || kind === 'kiwi' ? 0.177 : 0.091,
        0.062,
      ).rotation.x = 1.89;
    }
    return (t) => {
      body.position.x = 0.15 * Math.sin(t * 1.8);
      body.position.y = 0.44 + 0.07 * Math.sin(t * 3);
      body.rotation.z = 0.24 * Math.sin(t * (walking ? 5 : 2));
      wings.forEach((wing, i) => {
        const s = sides[i];
        if (walking) wing.rotation.z = s * (0.4 + 0.4 * Math.sin(t * 5));
        else wing.rotation.y = s * (0.14 + 0.7 * Math.sin(t * (butterfly ? 10 : eagle ? 3 : 5)));
      });
    };
  }

  function landmark(root, kind) {
    if (kind === 'giza') {
      // Keep the bases fixed while sunlight travels across the stone.
      for (const [x, y, h] of [
        [0, 0, 0.72],
        [-0.44, -0.12, 0.38],
        [0.37, -0.19, 0.29],
      ]) {
        const stone = pyramid(root, 0xe99b32, x, y, h / 2, h * 0.82, h / 2, h * 0.82);
        stone.rotation.x = Math.PI / 2;
        stone.rotation.order = 'ZXY';
        stone.rotation.z = 0.18;
        const cap = pyramid(root, 0xffdf6c, x, y, h * 0.89, h * 0.19, h * 0.12, h * 0.19);
        cap.rotation.copy(stone.rotation);
      }
      const glint = joint(root, 0, 0, 0.745);
      for (const angle of [0, Math.PI / 2]) block(glint, cream, 0, 0, 0, 0.012, 0.105, 0.012, angle);
      const sun = joint(root);
      ball(sun, 0xffc533, 0, 0, 0, 0.105, 0.105, 0.105);
      for (let i = 0; i < 4; i++) block(sun, 0xffdc77, 0, 0, 0, 0.017, 0.165, 0.015, (i * Math.PI) / 4);
      return (t) => {
        sun.position.set(0.47 * Math.cos(t * 0.9), 0.35 + 0.12 * Math.sin(t * 0.9), 0.68);
        sun.rotation.z = t;
        glint.rotation.z = -t;
        glint.scale.setScalar(0.1 + 0.9 * Math.pow(Math.cos(t * 1.6), 8));
      };
    }
    if (kind === 'fuji') {
      point(root, 0x575799, 0, 0.36, 0, 0.59, 0.36, 0.38);
      point(root, cream, 0, 0.61, 0, 0.187, 0.119, 0.127);
      const mist = joint(root, 0, 0.3, 0.28);
      for (const s of [-1, 0, 1]) ball(mist, cream, s * 0.11, 0, 0, 0.133, 0.066, 0.075);
      return (t) => {
        mist.position.x = 0.33 * Math.sin(t);
      };
    }
    if (kind === 'tower') {
      for (const s of sides) block(root, ink, s * 0.15, 0.366, 0, 0.049, 0.412, 0.071, s * 0.336);
      for (const [y, w] of [
        [0.29, 0.26],
        [0.56, 0.16],
        [0.81, 0.075],
      ])
        block(root, cocoa, 0, y, 0, w, 0.036, 0.082);
      point(root, ink, 0, 0.78, 0, 0.085, 0.29, 0.069);
      const beacon = ball(root, gold, 0, 1.06, 0, 0.063, 0.063, 0.063);
      return (t) => beacon.scale.setScalar(0.055 + 0.027 * Math.sin(4 * t));
    }
    block(root, cream, 0, 0.3, 0, 0.21, 0.3, 0.19);
    point(root, 0xb84825, 0, 0.71, 0, 0.33, 0.17, 0.32);
    const rotor = joint(root, 0, 0.55, 0.235);
    for (const angle of [0, Math.PI / 2]) block(rotor, cocoa, 0, 0, 0, 0.041, 0.484, 0.022, angle);
    ball(rotor, gold, 0, 0, 0.03, 0.075, 0.075, 0.045);
    return (t) => (rotor.rotation.z = t * 1.8);
  }

  for (const [iso, [kind, lat, lon]] of Object.entries(habitats)) {
    const feature = features.get(iso);
    if (!feature || !featureContains(feature, lon, lat)) continue;
    const normal = llv(lat, lon);
    const anchor = new T.Group();
    anchor.quaternion.copy(localFrame(lat, lon));
    const root = joint(anchor);
    const flying = ['egret', 'macaw', 'eagle', 'monarch'].includes(kind);
    const animate = ['giza', 'fuji', 'mill', 'tower'].includes(kind)
      ? landmark(root, kind)
      : ['panda', 'kangaroo', 'bear', 'elephant'].includes(kind)
        ? mammal(root, kind)
        : bird(root, kind);
    root.rotation.x = kind === 'giza' ? 0 : flying ? 0.18 : 0.53;
    root.position.z = flying ? 0.031 : 0.008;
    actors.push({ anchor, normal, animate, iso });
  }
  const mat = new T.MeshLambertMaterial({ color: 0xffffff, emissive: 0x010103 });
  const batches = Array.from(parts, ([kind, list]) => {
    const mesh = new T.InstancedMesh(shapes[kind], mat, list.length);
    mesh.instanceMatrix.setUsage(T.DynamicDrawUsage);
    mesh.frustumCulled = false;
    list.forEach(({ color }, i) => mesh.setColorAt(i, color));
    host.add(mesh);
    return { mesh, list };
  });
  return (t, radius, selected) => {
    for (const { normal, anchor, animate, iso } of actors) {
      anchor.position.copy(normal).multiplyScalar(radius);
      anchor.scale.setScalar(selected === iso ? 0.057 : 0.046);
      animate(t);
      anchor.updateMatrixWorld(true);
    }
    for (const { mesh, list } of batches) {
      list.forEach(({ o }, i) => mesh.setMatrixAt(i, o.matrixWorld));
      mesh.instanceMatrix.needsUpdate = true;
    }
  };
}
