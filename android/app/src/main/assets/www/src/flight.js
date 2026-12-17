import * as T from '../vendor/three.module.js';
import { llv } from './geo.js';

// A small twin-engine turboprop. Local +Z is the nose, +Y is the roof.
function airplane() {
  const plane = new T.Group();
  const white = 0xfff9e9,
    navy = 0x163958,
    orange = 0xff661f;
  function add(geometry, color, x, y, z, parent = plane) {
    const obj = new T.Mesh(
      geometry,
      new T.MeshPhongMaterial({ color: new T.Color(color).convertSRGBToLinear(), shininess: 36 }),
    );
    obj.position.set(x, y, z);
    parent.add(obj);
    return obj;
  }
  function oval(color, x, y, z, w, h, l) {
    add(new T.SphereGeometry(1, 16, 10), color, x, y, z).scale.set(w, h, l);
  }
  oval(white, 0, 0, 0, 0.143, 0.149, 0.91);
  oval(orange, 0, -0.039, 0.045, 0.14, 0.124, 0.84);
  oval(navy, 0, 0.074, 0.55, 0.109, 0.076, 0.178);
  function wings(span, length, z, color) {
    const shape = new T.Shape();
    shape.moveTo(0, 0.19);
    shape.lineTo(span, 0.034);
    shape.quadraticCurveTo(span + 0.08, -0.02, span, -length * 0.55);
    shape.lineTo(0, -length);
    shape.lineTo(-span, -length * 0.55);
    shape.quadraticCurveTo(-span - 0.08, -0.02, -span, 0.034);
    shape.closePath();
    const geo = new T.ExtrudeGeometry(shape, {
      depth: 0.035,
      bevelSize: 0.012,
      bevelThickness: 0.01,
      bevelSegments: 2,
    });
    geo.rotateX(Math.PI / 2);
    add(geo, color, 0, 0, z);
  }
  wings(0.93, 0.18, 0.083, white);
  wings(0.36, 0.105, -0.7, orange);
  const fin = new T.Shape();
  fin.moveTo(0, 0);
  fin.lineTo(0.31, 0.13);
  fin.lineTo(0.31, 0.21);
  fin.lineTo(0, 0.39);
  fin.closePath();
  const tail = new T.ExtrudeGeometry(fin, { depth: 0.035, bevelEnabled: false });
  tail.rotateZ(Math.PI / 2);
  tail.rotateY(Math.PI / 2);
  add(tail, orange, -0.017, 0, -0.87);
  const propellers = [];
  for (const s of [-1, 1]) {
    oval(orange, 0.89 * s, 0.002, 0.056, 0.085, 0.043, 0.098);
    oval(navy, 0.39 * s, -0.025, 0.137, 0.082, 0.09, 0.225);
    oval(orange, 0.39 * s, -0.025, 0.313, 0.081, 0.083, 0.074);
    const hub = new T.Group();
    hub.position.set(0.39 * s, -0.025, 0.384);
    plane.add(hub);
    propellers.push(hub);
    for (let i = 0; i < 3; i++) {
      const a = (i * Math.PI * 2) / 3;
      add(
        new T.BoxGeometry(0.029, 0.143, 0.014),
        navy,
        -0.088 * Math.sin(a),
        0.088 * Math.cos(a),
        0,
        hub,
      ).rotation.z = a;
    }
    for (let i = 0; i < 5; i++) oval(navy, s * 0.107, 0.084, 0.29 - i * 0.147, 0.023, 0.024, 0.04);
  }
  return { plane, propellers };
}

export function createFlight(world, camera) {
  const group = new T.Group();
  const { plane, propellers } = airplane();
  group.add(plane);
  group.visible = false;
  world.add(group);
  const segments = 144;
  let current = null;
  const norm = new T.Vector3(),
    tangent = new T.Vector3(),
    right = new T.Vector3();
  const basis = new T.Matrix4(),
    view = new T.Quaternion(),
    rotate = new T.Quaternion();
  function stop() {
    if (!current) return;
    for (const line of current.lines) {
      group.remove(line);
      line.geometry.dispose();
      line.material.dispose();
    }
    group.visible = false;
    current = null;
  }
  function recenter() {
    if (!current) return false;
    current.fromView = world.quaternion.clone();
    current.fromZ = camera.position.z;
    current.blend = 0;
    return true;
  }
  function start(start, end, destination) {
    if (!start || !end) return false;
    const a = llv(start.lat, start.lon),
      b = llv(end.lat, end.lon);
    const angle = a.angleTo(b);
    if (angle < 1e-6) return false;
    stop();
    const axis = new T.Vector3().crossVectors(a, b);
    if (axis.lengthSq() < 1e-15)
      axis.crossVectors(a, Math.abs(a.y) < 0.9 ? new T.Vector3(0, 1, 0) : new T.Vector3(1, 0, 0));
    axis.normalize();
    // The same spherical path drives the nose, trail and camera, even at the date line.
    const height = Math.min(0.135, 0.12 * angle);
    const sample = (out, u) =>
      out
        .copy(a)
        .applyAxisAngle(axis, u * angle)
        .multiplyScalar(1.021 + height * Math.sin(u * Math.PI));
    const path = Array.from({ length: segments + 1 }, (_, i) => sample(new T.Vector3(), i / segments));
    const route = new T.Line(
      new T.BufferGeometry().setFromPoints(path),
      new T.LineDashedMaterial({
        color: 0xffffff,
        dashSize: 0.018,
        gapSize: 0.012,
        transparent: true,
        opacity: 0.86,
      }),
    );
    route.computeLineDistances();
    const trail = new T.Mesh(
      new T.TubeGeometry(new T.CatmullRomCurve3(path), segments, 0.003, 5, false),
      new T.MeshBasicMaterial({ color: 0xffbe30 }),
    );
    trail.geometry.setDrawRange(0, 0);
    group.add(route, trail);
    group.visible = true;
    const startView = new T.Quaternion()
      .setFromRotationMatrix(new T.Matrix4().makeBasis(new T.Vector3().crossVectors(axis, a), axis, a))
      .invert();
    current = {
      angle,
      axis,
      startView,
      sample,
      destination,
      lines: [route, trail],
      elapsed: 0,
      t: 0,
      duration: 5 + angle * 6,
    };
    recenter();
    update(0);
    return true;
  }
  function update(dt) {
    const f = current;
    f.elapsed += dt;
    f.t = Math.min(1, f.elapsed / f.duration);
    f.blend = Math.min(1, f.blend + dt / 1.15);
    const blend = T.MathUtils.smoothstep(f.blend, 0, 1);
    const u = T.MathUtils.smoothstep(f.t, 0, 1);
    f.sample(plane.position, u);
    norm.copy(plane.position).normalize();
    tangent.crossVectors(f.axis, norm);
    right.crossVectors(norm, tangent);
    plane.quaternion.setFromRotationMatrix(basis.makeBasis(right, norm, tangent));
    plane.rotateX(-0.19 * Math.cos(Math.PI * u));
    plane.rotateZ(0.23 * Math.sin(2 * Math.PI * u));
    const cruise = Math.sin(Math.PI * u);
    plane.scale.setScalar((0.038 + 0.047 * cruise) * Math.min(1, 0.48 + f.angle * 2));
    for (const hub of propellers) hub.rotation.z = f.elapsed * 26;
    f.lines[1].geometry.setDrawRange(0, Math.floor(u * segments) * 30);
    // Parallel transport from the first frame prevents roll flips at the poles.
    view.copy(f.startView).multiply(rotate.setFromAxisAngle(f.axis, -u * f.angle));
    view.premultiply(rotate.setFromAxisAngle(new T.Vector3(0, 0, 1), 0.38));
    view.premultiply(rotate.setFromAxisAngle(new T.Vector3(1, 0, 0), -0.105 * cruise));
    world.quaternion.slerpQuaternions(f.fromView, view, blend);
    camera.position.z = T.MathUtils.lerp(f.fromZ, 1.72 + 0.37 * cruise, blend);
    if (f.t >= 1) {
      const destination = f.destination;
      stop();
      return destination;
    }
    return null;
  }
  return {
    start,
    stop,
    update,
    recenter,
    get current() {
      return current;
    },
  };
}
