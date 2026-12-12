/* ============================================================================
   globe.js — lõi đồ hoạ Three.js.
   So với bản gốc earth_v1_0.html, đã sửa:
   1. hit-test dùng bbox prefilter (7–100× nhanh hơn: ~0.01ms thay vì 1.9ms)
   2. vòng lặp render tự dừng khi tab ẩn -> hết bào mòn pin
   3. quán tính & tự xoay nhân với dt -> chạy đều ở cả 60Hz lẫn 120Hz
   4. giải phóng geometry/material đầy đủ khi dựng lại đất liền
   5. dựng đất liền theo lô (chunk) để không đứng cứng UI lúc khởi động
   ========================================================================== */
import * as THREE from '../vendor/three.module.js';
import { createScenery } from './scenery.js';
import { llv, polygonParts, normRing, featureContains } from './geo.js';
import { palette, assignColors, contStart, UNKNOWN_REGION } from './palette.js';
import { db } from './data.js';

const OCEAN_R = 0.9975;
const DEG = Math.PI / 180;

export function createGlobe({ stage, onSelect }) {
  const isMobile = matchMedia('(max-width:760px)').matches
    || /Android|iPhone|iPad|iPod/i.test(navigator.userAgent)
    || (navigator.maxTouchPoints || 0) > 1;
  const cpuThreads = Number(navigator.hardwareConcurrency) || 8;
  const deviceMemory = Number(navigator.deviceMemory) || 0;
  const isLowPower = isMobile && (cpuThreads <= 4 || (deviceMemory > 0 && deviceMemory <= 4));
  const targetFrameMs = isLowPower ? 1000 / 30 : 1000 / 60;
  let lastRenderAt = 0;

  /* ---------- trạng thái dùng chung ---------- */
  const S = {
    relief: true, atmo: true, geo: true, grid: false,
    labels: true, focus: true, water: true, spin: false, scenery: true,
    selected: null, selectedIso: null,
    dirty: true, paused: false,
  };

  /* ---------- scene ---------- */
  const scene = new THREE.Scene();
  scene.background = null;
  const camera = new THREE.PerspectiveCamera(38, 1, .05, 100);

  // Khoảng cách mặc định TÍNH TOÁN để cầu luôn nằm gọn trong khung ở mọi
  // tỉ lệ màn hình (kể cả màn gập ngang), thay vì hard-code gây tràn viền.
  function fitDistance() {
    const R = 1.07, m = .76;
    const halfFov = Math.tan(19 * DEG);
    const dV = R / (m * halfFov);
    const dH = R / (m * halfFov * Math.max(.4, camera.aspect));
    return THREE.MathUtils.clamp(Math.max(dV, dH), 1.45, 5.4);
  }
  camera.position.set(0, 0, fitDistance());

  // iPad 7-class hardware benefits much more from fewer shaded pixels than
  // from Retina-resolution output; retain a small adaptive range for clarity.
  const dprMax = isLowPower ? 1 : isMobile ? 1.25 : 2;
  const dprMin = isLowPower ? .65 : isMobile ? .8 : 1;
  let curDpr = Math.min(devicePixelRatio || 1, dprMax);

  const renderer = new THREE.WebGLRenderer({
    antialias: !isMobile, powerPreference: 'high-performance', alpha: true,
  });
  renderer.setClearColor(0x000000, 0);
  // Texture trong GLB ở không gian sRGB: bật để màu không bị tối/xám.
  renderer.outputEncoding = THREE.sRGBEncoding;
  renderer.toneMappingExposure = .92;
  stage.appendChild(renderer.domElement);

  const world = new THREE.Group();
  scene.add(world);
  const waterGroup = new THREE.Group(), landGroup = new THREE.Group();
  const envGroup = new THREE.Group(), overlayGroup = new THREE.Group();
  world.add(waterGroup, landGroup, envGroup, overlayGroup);

  /* Cảnh vật 3D: asset (B) của earth-cartoon, gắn theo từng quốc gia. */
  const scenery = createScenery({ getSurfaceRadius: () => landRadius(), lowPower: isLowPower });
  world.add(scenery.group);

/* ---------- mặt nước ---------- */
  function waveTexture(size = 512) {
    const width = size, height = size / 2;
    const c = document.createElement('canvas');
    c.width = width; c.height = height;
    const g = c.getContext('2d'), im = g.createImageData(width, height);
    let seed = 1337;
    const rr = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      const v = Math.max(0, Math.min(255, 128 + Math.sin(x * .17 + y * .065) * 8
        + Math.sin(x * .041 - y * .21) * 5 + (rr() - .5) * 9));
      im.data[i] = im.data[i + 1] = im.data[i + 2] = v; im.data[i + 3] = 255;
    }
    g.putImageData(im, 0, 0);
    const t = new THREE.CanvasTexture(c);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(5, 3);
    return t;
  }
  const wave = waveTexture(isLowPower ? 256 : 512);
  const oceanMat = new THREE.MeshPhongMaterial({
    color: 0x0a4e73, specular: 0x000000, shininess: 700, bumpMap: wave, bumpScale: .004,
  });
  const ocean = new THREE.Mesh(
    new THREE.SphereGeometry(OCEAN_R, isMobile ? 72 : 104, isMobile ? 48 : 72), oceanMat);
  waterGroup.add(ocean);

  const waterFresnel = new THREE.Mesh(
    new THREE.SphereGeometry(OCEAN_R * 1.007, isMobile ? 64 : 96, isMobile ? 42 : 64),
    new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      uniforms: { uTime: { value: 0 } },
      vertexShader: 'varying vec3 vN;varying vec3 vV;varying vec3 vP;'
        + 'void main(){vec4 mv=modelViewMatrix*vec4(position,1.);vN=normalize(normalMatrix*normal);'
        + 'vV=normalize(-mv.xyz);vP=position;gl_Position=projectionMatrix*mv;}',
      fragmentShader: 'uniform float uTime;varying vec3 vN;varying vec3 vV;varying vec3 vP;'
        + 'void main(){float fres=pow(1.0-max(dot(vN,vV),0.0),3.2);'
        + 'float sh=.5+.5*sin((vP.x*17.0+vP.y*27.0-vP.z*11.0)+uTime*.55);'
        + 'gl_FragColor=vec4(vec3(.30,.84,1.0),fres*.10+sh*.006);}',
    }));
  waterFresnel.renderOrder = 0;
  waterGroup.add(waterFresnel);

  const atmosphere = new THREE.Mesh(
    new THREE.SphereGeometry(1.045, 64, 42),
    new THREE.ShaderMaterial({
      transparent: true, side: THREE.BackSide, depthWrite: false, blending: THREE.AdditiveBlending,
      vertexShader: 'varying vec3 n;varying vec3 v;void main(){vec4 mv=modelViewMatrix*vec4(position,1.);'
        + 'n=normalize(normalMatrix*normal);v=normalize(-mv.xyz);gl_Position=projectionMatrix*mv;}',
      fragmentShader: 'varying vec3 n;varying vec3 v;void main(){float f=pow(1.-max(dot(n,v),0.),3.);'
        + 'gl_FragColor=vec4(vec3(.12,.58,.82),f*.28);}',
    }));
  envGroup.add(atmosphere);

  /* ---------- gợn sóng khi chọn ---------- */
  const rippleMat = new THREE.MeshBasicMaterial({
    color: 0xffffff, transparent: true, opacity: 0,
    side: THREE.DoubleSide, depthWrite: false,
  });
  const ripple = new THREE.Mesh(new THREE.RingGeometry(.010, .018, 56), rippleMat);
  ripple.visible = false; ripple.renderOrder = 9;
  overlayGroup.add(ripple);
  let rippleStart = 0, rippleOn = false;

  function startRipple(lat, lon) {
    if (lat == null || lon == null) return;
    const p = llv(lat, lon, landRadius() + 0.022);
    ripple.position.copy(p);
    ripple.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), p.clone().normalize());
    ripple.scale.setScalar(1);
    ripple.visible = true;
    rippleStart = performance.now();
    rippleOn = true;
    S.dirty = true;
  }

  /* ---------- ánh sáng ----------
     Ambient thấp để màu châu lục giữ độ đậm. Nguồn sáng phụ LỆCH sang một bên
     để vệt phản chiếu mặt biển không rơi vào giữa quả cầu (giữa màn hình). */
  scene.add(new THREE.AmbientLight(0xffffff, .30));
  const hemi = new THREE.HemisphereLight(0xfffbf3, 0x7a7167, .18);
  scene.add(hemi);
  const sun = new THREE.DirectionalLight(0xffffff, .98);
  sun.position.set(3.8, 2.5, 4.4);
  scene.add(sun);
  const rim = new THREE.DirectionalLight(0xbfe8ff, .22); rim.position.set(-4.2, 1.4, -2.2); scene.add(rim);
  const fill = new THREE.DirectionalLight(0xfff0d4, .16); fill.position.set(-3, -1, 1.2); scene.add(fill);
/* ============================================================================
   TESSELLATE — biến tam giác PHẲNG thành tam giác trên mặt cầu.
   Vấn đề gốc: tam giác Three.js là dây cung thẳng, nên một tam giác lớn
   (Canada, Nga...) sẽ lõm xuống dưới mặt nước, trông như một "vệt nước"
   khổng lồ. Ở đây ta cắt đệ quy theo cạnh dài nhất rồi đưa mọi đỉnh mới
   về đúng bán kính cầu.
   ========================================================================== */
  /* Bán kính lớp đất.
   Bản gốc dùng 1.018 (cao hơn mặt nước 0.0205 ~ 130km) để đất "nổi" rõ.
   Nhưng khi bay tới một nước nhỏ như Israel, camera rất gần và các "vách"
   cao 130km của nước lân cận lộ ra như những mảnh kính tối, rất khó nhìn.
   Ta hạ còn 1.0055 (~35km): vẫn thấy rõ đất nổi ở cự ly toàn cầu, nhưng
   khi phóng to thì bề mặt phẳng và sạch. */
const LAND_R_RELIEF = 1.0055;
const LAND_R_FLAT = 1.0022;
const landRadius = () => (S.relief ? LAND_R_RELIEF : LAND_R_FLAT);
const MAX_EDGE_RAD = 8 * DEG;
  const MAX_DEPTH = 8;

  function countryGeometry(f, radius) {
    const pos = [], norm = [];
    let minRadius = Infinity, tris = 0;

    const edgeAngle = (a, b) => Math.acos(THREE.MathUtils.clamp(a.dot(b) / (radius * radius), -1, 1));
    const sphereMid = (a, b) => {
      const m = a.clone().add(b);
      if (m.lengthSq() < 1e-14) m.copy(a).lerp(b, .5);
      return m.normalize().multiplyScalar(radius);
    };
    const unitOf = (p) => llv(p[1], p[0], 1).normalize();

    function emit(a, b, c, depth) {
      const ab = edgeAngle(a, b), bc = edgeAngle(b, c), ca = edgeAngle(c, a);
      const max = ab > bc ? (ab > ca ? ab : ca) : (bc > ca ? bc : ca);
      if (max <= MAX_EDGE_RAD || depth >= MAX_DEPTH) {
        for (const v of [a, b, c]) {
          pos.push(v.x, v.y, v.z);
          const n = v.clone().normalize();
          norm.push(n.x, n.y, n.z);
        }
        const cr = (a.length() + b.length() + c.length()) / 3;
        if (cr < minRadius) minRadius = cr;
        tris++;
        return;
      }
      // Cắt đôi cạnh dài nhất: số tam giác tăng ít hơn hẳn so với chia 4.
      if (ab >= bc && ab >= ca) {
        const m = sphereMid(a, b);
        emit(a, m, c, depth + 1); emit(m, b, c, depth + 1);
      } else if (bc >= ca) {
        const m = sphereMid(b, c);
        emit(a, b, m, depth + 1); emit(a, m, c, depth + 1);
      } else {
        const m = sphereMid(c, a);
        emit(a, b, m, depth + 1); emit(m, b, c, depth + 1);
      }
    }

    for (const poly of polygonParts(f)) {
      if (!poly?.length) continue;
      const rings = poly.map(r => {
        const a = r.slice();
        if (a.length > 1 && a[0][0] === a[a.length - 1][0] && a[0][1] === a[a.length - 1][1]) a.pop();
        return a;
      }).filter(r => r.length >= 3);
      if (!rings.length) continue;

      // Chiếu Lambert cục bộ CHỈ để có một cách tam giác hoá hợp lệ ban đầu;
      // mesh kết quả vẫn nằm hoàn toàn trên mặt cầu.
      const center = new THREE.Vector3();
      for (const p of rings[0]) center.add(unitOf(p));
      if (center.lengthSq() < 1e-10) center.copy(unitOf(rings[0][0]));
      center.normalize();

      const ref = Math.abs(center.y) < .92 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0);
      const axisX = new THREE.Vector3().crossVectors(ref, center).normalize();
      const axisY = new THREE.Vector3().crossVectors(center, axisX).normalize();
      const lambert = (p) => {
        const v = unitOf(p);
        const k = Math.sqrt(2 / Math.max(1e-7, 1 + center.dot(v)));
        return new THREE.Vector2(k * v.dot(axisX), k * v.dot(axisY));
      };

      let tris2;
      try {
        tris2 = THREE.ShapeUtils.triangulateShape(
          rings[0].map(lambert), rings.slice(1).map(r => r.map(lambert)));
      } catch (err) {
        // Polygon quá bất thường (vòng tự cắt): bỏ qua thay vì làm hỏng cả bản đồ.
        continue;
      }

      // ShapeUtils đánh chỉ số theo vòng ngoài trước, rồi tới từng lỗ.
      const all = rings.flat();
      for (const t of tris2) {
        const pa = all[t[0]], pb = all[t[1]], pc = all[t[2]];
        if (!pa || !pb || !pc) continue;
        emit(llv(pa[1], pa[0], radius), llv(pb[1], pb[0], radius), llv(pc[1], pc[0], radius), 0);
      }
    }

    const g = new THREE.BufferGeometry();
    // Tam giác phi chỉ số là cố ý: mỗi đỉnh thuộc trọn vẹn một tam giác con.
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(norm, 3));
    g.computeBoundingSphere();
    g.userData.triangles = tris;
    g.userData.minRadius = minRadius;
    return g;
  }
/* ---------- đường viền: vật liệu nét đứt chạy được ---------- */
  const dashMaterials = [];

  function dashMaterial(color, dash = .012, gap = .009, speed = .035) {
    const mat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false,
      uniforms: {
        uColor: { value: new THREE.Color(color) },
        uDash: { value: dash }, uGap: { value: gap },
        uSpeed: { value: speed }, uTime: { value: 0 }, uOpacity: { value: 1 },
      },
      vertexShader: 'attribute float lineDistance;varying float vL;'
        + 'void main(){vL=lineDistance;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0);}',
      fragmentShader: 'uniform vec3 uColor;uniform float uDash,uGap,uSpeed,uTime,uOpacity;varying float vL;'
        + 'void main(){float period=max(.0001,uDash+uGap);'
        + 'float x=mod(vL-uTime*uSpeed,period);if(x>uDash)discard;'
        + 'float edge=min(x,uDash-x);'
        + 'float aa=smoothstep(0.0,min(.0015,uDash*.22),edge);'
        + 'gl_FragColor=vec4(uColor,uOpacity*max(.72,aa));}',
    });
    dashMaterials.push(mat);
    return mat;
  }

  function lineGeometry(geo, r) {
    const pos = [];
    const add = (line) => {
      for (let i = 0; i < line.length - 1; i++) {
        const a = llv(line[i][1], line[i][0], r), b = llv(line[i + 1][1], line[i + 1][0], r);
        pos.push(a.x, a.y, a.z, b.x, b.y, b.z);
      }
    };
    if (geo.type === 'MultiLineString') geo.coordinates.forEach(add);
    else if (geo.type === 'LineString') add(geo.coordinates);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    return g;
  }

  /** Tường bờ: dựng từ topojson.mesh (đường bờ liên nối), có chỉ số tam giác. */
  function coastWallGeometry(geo, r0, r1) {
    const pos = [], idx = [];
    let o = 0;
    const add = (line) => {
      for (let i = 0; i < line.length - 1; i++) {
        const a0 = llv(line[i][1], line[i][0], r0), a1 = llv(line[i][1], line[i][0], r1);
        const b0 = llv(line[i + 1][1], line[i + 1][0], r0), b1 = llv(line[i + 1][1], line[i + 1][0], r1);
        pos.push(a0.x, a0.y, a0.z, a1.x, a1.y, a1.z, b0.x, b0.y, b0.z, b1.x, b1.y, b1.z);
        idx.push(o, o + 2, o + 1, o + 1, o + 2, o + 3);
        o += 4;
      }
    };
    if (geo.type === 'MultiLineString') geo.coordinates.forEach(add);
    else if (geo.type === 'LineString') add(geo.coordinates);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setIndex(idx);
    g.computeVertexNormals();
    return g;
  }

  /* ---------- dựng / xoá đất liền ---------- */
  let countryMeshes = [], meshById = new Map(), colorIdx = new Map();
  let coastWall = null, coastLine = null, borderLine = null, selectedBorder = null;
  const labelAnchor = new Map();
  const fitCacheCountry = new Map(), fitCacheContinent = new Map();

  /* metaFor nhận một "feature" của TopoJSON. Nhiều chỗ gọi với giá trị có thể
     là undefined (vd. mesh chưa gán feature), nên phải phòng vệ. */
  const metaFor = (f) =>
    (f == null ? null : db.metaByNum.get(String(f.id).padStart(3, '0'))) || null;

  function disposeLand() {
    for (const m of countryMeshes) {
      landGroup.remove(m);
      m.geometry.dispose();
      m.material.dispose();
    }
    countryMeshes = [];
    meshById = new Map();
    for (const m of [coastWall, coastLine, borderLine]) {
      if (!m) continue;
      landGroup.remove(m);
      m.geometry.dispose();
      m.material.dispose();
    }
    coastWall = coastLine = borderLine = null;
    dashMaterials.length = 0;
  }
/** Dựng lại toàn bộ lớp đất liền, chia lô để không đứng cứng UI. */
    async function buildLand(onTick) {
    disposeLand();
    labelAnchor.clear();

    const radius = landRadius();

    /* Bảng màu theo châu lục — phải tính trước khi tạo mesh. */
    const geoms = db.topo50.objects.countries.geometries || [];
    const regionOf = (i) => {
      const m = db.metaByNum.get(String(geoms[i]?.id).padStart(3, '0'));
      if (m?.region && contStart.has(m.region)) return m.region;
      return (m?.name?.common || '') === 'Antarctica' ? 'Antarctic' : UNKNOWN_REGION;
    };
    colorIdx = assignColors(db.topo50, geoms, regionOf);

    let n = 0;
    for (const f of db.features) {
      const geom = countryGeometry(f, radius);
      if (!geom.getAttribute('position').count) continue;
      // KHÔNG bật transparent khi opacity = 1: bật early-Z và loại bỏ
      // việc phải sắp xếp trong suốt cho 241 mesh trên mỗi khung hình.
      const mat = new THREE.MeshStandardMaterial({
        color: palette[colorIdx.get(String(f.id)) ?? 0],
        roughness: .50, metalness: 0, side: THREE.FrontSide,
        transparent: false, depthWrite: true,
      });
      const mesh = new THREE.Mesh(geom, mat);
      mesh.userData.feature = f;
      mesh.userData.base = mat.color.getStyle();
      mesh.renderOrder = 2;
      landGroup.add(mesh);
      countryMeshes.push(mesh);
      meshById.set(String(f.id), mesh);

      const m = metaFor(f);
      if (m) { const a = featureAnchor(f); if (a) labelAnchor.set(m.cca3, a); }

      if (++n % 24 === 0) {
        S.dirty = true;
        await new Promise(r => setTimeout(r, 0));
        onTick?.(n / db.features.length);
      }
    }

    const obj = db.topo50.objects.countries;
    const coast = topojson.mesh(db.topo50, obj, (a, b) => a === b);
    const borders = topojson.mesh(db.topo50, obj, (a, b) => a !== b);

    coastWall = new THREE.Mesh(
      coastWallGeometry(coast, OCEAN_R + .001, radius),
      new THREE.MeshStandardMaterial({
        color: 0x15485d, roughness: .88, metalness: 0,
        side: THREE.DoubleSide, transparent: true, opacity: .96,
      }));
    coastWall.renderOrder = 1;
    landGroup.add(coastWall);

    coastLine = new THREE.LineSegments(lineGeometry(coast, radius + .0016),
      dashMaterial(0x102f3b, .010, .008, .026));
    coastLine.computeLineDistances();
    coastLine.renderOrder = 3;
    landGroup.add(coastLine);

    borderLine = new THREE.LineSegments(lineGeometry(borders, radius + .0022),
      dashMaterial(0x2c5f74, .006, .010, 0));
    borderLine.renderOrder = 4;
    landGroup.add(borderLine);

    // Đặt cảnh vật 3D (asset B) lên các quốc gia.
    await buildScenery();

    fitCacheCountry.clear();
    fitCacheContinent.clear();
    applyFocus();
    S.dirty = true;
  }

  let sceneryPromise = null;
  function buildScenery() {
    if (sceneryPromise) return sceneryPromise;
    sceneryPromise = scenery.load()
      .then(() => { S.dirty = true; })
      .catch((e) => { console.warn('scenery', e); });
    return sceneryPromise;
  }

  /* ---------- aircraft route and follow-camera ---------- */
  const flightGroup = new THREE.Group();
  flightGroup.name = 'country-flight';
  world.add(flightGroup);
  const aircraft = new THREE.Group();
  const planeMat = new THREE.MeshStandardMaterial({ color: 0xf8fbff, roughness: .42, metalness: .12 });
  const wingMat = new THREE.MeshStandardMaterial({ color: 0xf2a93b, roughness: .48, metalness: .06 });
  const glassMat = new THREE.MeshStandardMaterial({ color: 0x4cafd1, roughness: .24, metalness: .18 });
  const fuselage = new THREE.Mesh(new THREE.CylinderGeometry(.009, .014, .22, 10), planeMat);
  fuselage.rotation.x = Math.PI / 2;
  aircraft.add(fuselage);
  const nose = new THREE.Mesh(new THREE.ConeGeometry(.011, .052, 10), planeMat);
  nose.rotation.x = Math.PI / 2;
  nose.position.z = .132;
  aircraft.add(nose);
  const cockpit = new THREE.Mesh(new THREE.SphereGeometry(.009, 10, 8), glassMat);
  cockpit.scale.set(.8, .58, 1.45);
  cockpit.position.set(0, .011, .035);
  aircraft.add(cockpit);

  // Swept, tapered wing and tail-plane silhouettes replace the old blocky cross.
  function addHorizontalWing(span, rootLead, rootTrail, tipLead, tipTrail, z = 0, material = wingMat) {
    const shape = new THREE.Shape();
    shape.moveTo(-span * .12, rootLead);
    shape.lineTo(-span * .5, tipLead);
    shape.lineTo(-span * .5, tipTrail);
    shape.lineTo(-span * .12, rootTrail);
    shape.lineTo(span * .12, rootTrail);
    shape.lineTo(span * .5, tipTrail);
    shape.lineTo(span * .5, tipLead);
    shape.lineTo(span * .12, rootLead);
    shape.closePath();
    const geometry = new THREE.ExtrudeGeometry(shape, { depth: .007, bevelEnabled: true, bevelSegments: 1, steps: 1, bevelSize: .0015, bevelThickness: .0015 });
    geometry.rotateX(Math.PI / 2);
    geometry.translate(0, .0035, z);
    aircraft.add(new THREE.Mesh(geometry, material));
  }
  addHorizontalWing(.205, .052, -.025, -.012, -.032);
  addHorizontalWing(.12, .02, -.016, -.012, -.025, -.092);
  const fin = new THREE.Mesh(new THREE.BoxGeometry(.008, .028, .048), wingMat);
  fin.position.set(0, .014, -.097);
  aircraft.add(fin);
  aircraft.scale.setScalar(1.4);
  flightGroup.add(aircraft);
  const ambientFlights = [[35, 139, 1], [40, -74, -1], [51, 0, 1], [-23, -46, -1],
    [1, 104, 1], [25, 55, -1], [19, 72, 1], [48, 2, -1]];
  for (const [lat, lon, heading] of ambientFlights) {
    const marker = aircraft.clone(true);
    marker.scale.setScalar(.52);
    const radial = llv(lat, lon, 1).normalize();
    const tangent = new THREE.Vector3(0, 0, 1).cross(radial).normalize().multiplyScalar(heading);
    const right = new THREE.Vector3().crossVectors(radial, tangent).normalize();
    const up = new THREE.Vector3().crossVectors(tangent, right).normalize();
    marker.position.copy(radial).multiplyScalar(1.055);
    marker.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(right, up, tangent));
    marker.userData.ambient = true;
    flightGroup.add(marker);
  }
  aircraft.visible = false;
  let flight = null;
  let flightReferenceAngle = null;
  const flightPathSamples = 64;

  function getFlightReferenceAngle() {
    if (flightReferenceAngle !== null) return flightReferenceAngle;
    const brunei = db.features.find(feature => metaFor(feature)?.cca3 === 'BRN');
    const southKorea = db.features.find(feature => metaFor(feature)?.cca3 === 'KOR');
    const from = brunei && featureAnchor(brunei);
    const to = southKorea && featureAnchor(southKorea);
    flightReferenceAngle = from && to
      ? llv(from.lat, from.lon, 1).angleTo(llv(to.lat, to.lon, 1))
      : 0.6087; // Fallback: Brunei–Seoul great-circle angle.
    return Math.max(flightReferenceAngle, 0.01);
  }

  function pathDirection(a, rotation, angle, t) {
    const direction = a.clone().applyQuaternion(rotation.clone().slerp(new THREE.Quaternion(), 1 - t));
    // Keep arc route robust for near-antipodal routes and lift it above the terrain.
    if (angle > Math.PI - .02) direction.copy(a).lerp(a.clone().applyQuaternion(rotation), t).normalize();
    return direction;
  }

  function startFlight(fromFeature, toFeature) {
    const start = featureAnchor(fromFeature), end = featureAnchor(toFeature);
    if (!start || !end) return false;
    const a = llv(start.lat, start.lon, 1).normalize();
    const b = llv(end.lat, end.lon, 1).normalize();
    const angle = a.angleTo(b);
    if (angle < .001) return false;
    const rotation = new THREE.Quaternion().setFromUnitVectors(a, b);
    const points = [];
    for (let i = 0; i <= flightPathSamples; i++) {
      const t = i / flightPathSamples;
      points.push(pathDirection(a, rotation, angle, t).multiplyScalar(1.035 + Math.sin(Math.PI * t) * .17));
    }
    for (const key of ['route', 'trail']) {
      const old = flightGroup.userData[key];
      if (!old) continue;
      flightGroup.remove(old);
      old.geometry.dispose();
      old.material.dispose();
      delete flightGroup.userData[key];
    }
    // The complete route stays faint; the bright trail grows behind the airplane
    // so the animation reads as a journey rather than a line appearing by itself.
    const route = new THREE.Mesh(
      new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points), 96, .0017, 5, false),
      new THREE.MeshBasicMaterial({ color: 0xffc857, transparent: true, opacity: .16, depthWrite: false }));
    const trailGeometry = new THREE.BufferGeometry();
    const trailPositions = new Float32Array((flightPathSamples + 1) * 3);
    const trailAttribute = new THREE.BufferAttribute(trailPositions, 3).setUsage(THREE.DynamicDrawUsage);
    trailGeometry.setAttribute('position', trailAttribute);
    trailGeometry.setDrawRange(0, 0);
    const trail = new THREE.Line(trailGeometry,
      new THREE.LineBasicMaterial({ color: 0xffc857, transparent: true, opacity: .96, depthWrite: false }));
    route.renderOrder = 10;
    trail.renderOrder = 11;
    flightGroup.userData.route = route;
    flightGroup.userData.trail = trail;
    flightGroup.add(route, trail);

    const referenceAngle = getFlightReferenceAngle();
    const duration = THREE.MathUtils.clamp(angle / referenceAngle * 20, 4, 120);
    const cameraDirection = camera.position.clone().normalize();
    flight = {
      a, b, rotation, angle, points, route, trail, trailPositions,
      fromFeature, toFeature, t: 0, elapsed: 0, duration,
      cameraStartDirection: cameraDirection,
      cameraStartDistance: camera.position.length(), cameraBlend: 0,
    };
    aircraft.visible = true;
    tween = null;
    inertiaSpeed = 0;
    S.spin = false;
    S.dirty = true;
    return true;
  }

  function recenterFlight() {
    if (!flight) { resetView(); return false; }
    flight.cameraStartDirection.copy(camera.position).normalize();
    flight.cameraStartDistance = camera.position.length();
    flight.cameraBlend = 0;
    S.dirty = true;
    return true;
  }

  function stopFlight() {
    flight = null;
    aircraft.visible = false;
    resetView();
  }

  /* ---------- xích đạo, chí tuyến, lưới toạ độ ---------- */
  function latLine(lat, color, opacity, dashed, r = 1.026) {
    const pts = [];
    for (let lon = -180; lon <= 180; lon += 2) pts.push(llv(lat, lon, r));
    const g = new THREE.BufferGeometry().setFromPoints(pts);
    const m = dashed
      ? new THREE.LineDashedMaterial({ color, transparent: true, opacity, dashSize: .025, gapSize: .018 })
      : new THREE.LineBasicMaterial({ color, transparent: true, opacity });
    const ln = new THREE.Line(g, m);
    if (dashed) ln.computeLineDistances();
    return ln;
  }
  function lonLine(lon, color, opacity, dashed = true, r = 1.026) {
    const pts = [];
    for (let lat = -89; lat <= 89; lat += 2) pts.push(llv(lat, lon, r));
    const g = new THREE.BufferGeometry().setFromPoints(pts);
    const m = dashed
      ? new THREE.LineDashedMaterial({ color, transparent: true, opacity, dashSize: .022, gapSize: .020 })
      : new THREE.LineBasicMaterial({ color, transparent: true, opacity });
    const ln = new THREE.Line(g, m);
    if (dashed) ln.computeLineDistances();
    return ln;
  }

  const geoGroup = new THREE.Group();
  geoGroup.add(
    latLine(0, 0xffa21a, .90, false, 1.032),
    latLine(23.4366, 0xf2b84d, .38, true),
    latLine(-23.4366, 0xf2b84d, .38, true),
    latLine(66.5634, 0xf2b84d, .27, true),
    latLine(-66.5634, 0xf2b84d, .27, true),
    lonLine(0, 0x3a738b, .22),
  );
  envGroup.add(geoGroup);

  const gridGroup = new THREE.Group();
  for (let a = -60; a <= 60; a += 30) if (a !== 0) gridGroup.add(latLine(a, 0x315f73, .10, true));
  for (let a = -150; a <= 180; a += 30) if (a !== 0) gridGroup.add(lonLine(a, 0x315f73, .09, true));
  gridGroup.visible = false;
  envGroup.add(gridGroup);
/* ---------- tâm & góc nhìn cho từng nước ---------- */
  function ringAreaAbs(ring) {
    let a = 0;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      a += ring[j][0] * ring[i][1] - ring[i][0] * ring[j][1];
    }
    return Math.abs(a) * .5;
  }
  function segDistSq(px, py, ax, ay, bx, by) {
    const dx = bx - ax, dy = by - ay;
    if (dx === 0 && dy === 0) return (px - ax) ** 2 + (py - ay) ** 2;
    let t = ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy);
    t = Math.max(0, Math.min(1, t));
    const x = ax + t * dx, y = ay + t * dy;
    return (px - x) ** 2 + (py - y) ** 2;
  }
  /** point-in-ring trên ring đã chuẩn hoá (không cấp phát). */
  function ringHit(ring, x, y) {
    let inside = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const yi = ring[i][1], yj = ring[j][1], xi = ring[i][0], xj = ring[j][0];
      if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / ((yj - yi) || 1e-12) + xi) inside = !inside;
    }
    return inside;
  }

  /** Điểm "sâu nhất" trong đa giác: dùng làm vị trí nhãn và tâm khi zoom. */
  function featureAnchor(f) {
    let best = null, bestArea = -1;
    for (const poly of polygonParts(f)) {
      if (!poly?.length) continue;
      const outer = normRing(poly[0]);
      if (outer.length < 3) continue;
      const area = ringAreaAbs(outer);
      if (area <= bestArea) continue;

      // holes chuẩn hoá 1 lần thay vì mỗi lần gọi pick()
      const holes = poly.slice(1).map(h => normRing(h));
      const pick = (x, y) => {
        if (!ringHit(outer, x, y) || holes.some(h => ringHit(h, x, y))) return null;
        let d = Infinity;
        for (let i = 0; i < outer.length; i++) {
          const a = outer[i], b = outer[(i + 1) % outer.length];
          d = Math.min(d, segDistSq(x, y, a[0], a[1], b[0], b[1]));
        }
        for (const h of holes) {
          for (let i = 0; i < h.length; i++) {
            const a = h[i], b = h[(i + 1) % h.length];
            d = Math.min(d, segDistSq(x, y, a[0], a[1], b[0], b[1]));
          }
        }
        return d;
      };

      let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
      let cx = 0, cy = 0;
      for (const p of outer) {
        if (p[0] < minX) minX = p[0];
        if (p[0] > maxX) maxX = p[0];
        if (p[1] < minY) minY = p[1];
        if (p[1] > maxY) maxY = p[1];
        cx += p[0]; cy += p[1];
      }
      cx /= outer.length; cy /= outer.length;

      let px = cx, py = cy, pd = pick(cx, cy) ?? -1;
      if (pd < 0) {
        for (let gx = 0; gx <= 10; gx++) {
          for (let gy = 0; gy <= 10; gy++) {
            const x = minX + (maxX - minX) * (gx / 10);
            const y = minY + (maxY - minY) * (gy / 10);
            const d = pick(x, y);
            if (d != null && d > pd) { pd = d; px = x; py = y; }
          }
        }
      }
      best = { lon: px, lat: py };
      bestArea = area;
    }
    return best;
  }

  /** Vectors rìa đất liền để ước lượng góc chiếm khi zoom. */
  function sampleVectors(f, stepFactor = 140) {
    const out = [];
    for (const poly of polygonParts(f)) {
      for (const ring of poly) {
        if (!ring?.length) continue;
        const step = Math.max(1, Math.floor(ring.length / stepFactor));
        for (let i = 0; i < ring.length; i += step) out.push(llv(ring[i][1], ring[i][0], 1).normalize());
      }
    }
    return out;
  }
/* ---------- chọn / bỏ chọn ---------- */
  function applyFocus() {
    const sel = S.selectedIso;
    // Khi bật chế độ tập trung, phải ẩn LUÔN cả tường bờ và đường biên giới
    // của các nước khác. Nếu không, các "vách đất" cao của nước lân cận sẽ
    // vẫn hiện lên như những mảnh tối treo quanh nước đang chọn.
    const dim = !!(sel && S.focus);
    for (const m of countryMeshes) {
      if (!m.userData.feature) continue;
      const iso = metaFor(m.userData.feature)?.cca3;
      const isSel = sel && iso === sel;
      // Giữ tất cả các nước còn nhìn thấy; nước khác chỉ bị làm mờ màu,
      // giống bản v2.6 (không ẩn hoàn toàn).
      m.visible = true;
      if (dim && !isSel) m.material.color.set(0xd2dae0);
      else m.material.color.set(m.userData.base);
      // Keep every country on the same radial surface. Scaling only the
      // selected mesh made it rise above its coast and scenery at close zoom.
    }
    if (coastWall) coastWall.visible = !dim;
    if (coastLine) coastLine.visible = !dim;
    if (borderLine) borderLine.visible = !dim;
    if (selectedBorder) selectedBorder.visible = !!sel;
    if (S.selected) drawSelectedBorder(S.selected);
    else clearSelectedBorder();
    S.dirty = true;
  }

  function clearSelectedBorder() {
    if (!selectedBorder) return;
    const i = dashMaterials.indexOf(selectedBorder.material);
    if (i >= 0) dashMaterials.splice(i, 1);
    overlayGroup.remove(selectedBorder);
    selectedBorder.geometry.dispose();
    selectedBorder.material.dispose();
    selectedBorder = null;
  }

  function drawSelectedBorder(f) {
    clearSelectedBorder();
    const r = landRadius() + 0.020;
    const lines = [];
    for (const poly of polygonParts(f)) {
      for (const ring of poly) {
        for (let i = 0; i < ring.length - 1; i++) {
          const a = llv(ring[i][1], ring[i][0], r), b = llv(ring[i + 1][1], ring[i + 1][0], r);
          lines.push(a.x, a.y, a.z, b.x, b.y, b.z);
        }
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(lines, 3));
    selectedBorder = new THREE.LineSegments(g, dashMaterial(0xffffff, .012, .008, .070));
    selectedBorder.computeLineDistances();
    selectedBorder.renderOrder = 8;
    overlayGroup.add(selectedBorder);
  }

  function fitCountry(m, f) {
    const key = m?.cca3 || String(f.id);
    if (fitCacheCountry.has(key)) return fitCacheCountry.get(key);
    const anc = labelAnchor.get(m?.cca3) || featureAnchor(f)
      || { lat: m?.latlng?.[0] || 0, lon: m?.latlng?.[1] || 0 };
    const c = llv(anc.lat, anc.lon, 1).normalize();
    let maxA = 0;
    for (const v of sampleVectors(f, 120)) maxA = Math.max(maxA, c.angleTo(v));
    const fit = { anchor: anc, ang: Math.max(maxA, 3.8 * DEG) };
    fitCacheCountry.set(key, fit);
    return fit;
  }

  const continentKey = (m) =>
    !m ? null : m.region === 'Americas'
      ? (m.subregion === 'South America' ? 'South America' : 'North America')
      : (m.region || null);

  function fitContinent(m) {
    const key = continentKey(m) || 'world';
    if (fitCacheContinent.has(key)) return fitCacheContinent.get(key);
    const list = db.features.filter(f => continentKey(metaFor(f)) === key);
    if (!list.length) {
      const fit = { anchor: { lat: 20, lon: 20 }, ang: 48 * DEG };
      fitCacheContinent.set(key, fit);
      return fit;
    }
    const sum = new THREE.Vector3();
    const pts = [];
    for (const f of list) {
      const mm = metaFor(f);
      const af = fitCountry(mm, f);
      sum.add(llv(af.anchor.lat, af.anchor.lon, 1).normalize()
        .multiplyScalar(Math.max(1, Math.sqrt(mm?.area || 1))));
      pts.push(...sampleVectors(f, 260));
    }
    if (sum.lengthSq() < 1e-9) sum.set(1, 0, 0);
    sum.normalize();
    const anchor = { lat: Math.asin(sum.y) / DEG, lon: Math.atan2(-sum.z, sum.x) / DEG };
    const c = llv(anchor.lat, anchor.lon, 1).normalize();
    let maxA = 0;
    for (const v of pts) maxA = Math.max(maxA, c.angleTo(v));
    const fit = { anchor, ang: Math.max(maxA, 18 * DEG) };
    fitCacheContinent.set(key, fit);
    return fit;
  }

  /** Khoảng cách máy quay để nước vừa khít khung hình. */
  /**
   * Khoảng cách máy quay để nước vừa khít khung hình.
   * Hạn chế dưới (minD) rất quan trọng: nếu không, bay tới một nước rất nhỏ
   * sẽ đưa camera sát mặt cầu, khiến bề mặt đất bị giãn cực và nhãn chồng
   * lên nhau. 1.42 là khoảng cách mà bán kính quả cầu vẫn chiếm ~40% chiều cao.
   */
  function distanceForFit(alpha, targetNdc = .5) {
    const rr = landRadius();
    const tanBeta = Math.max(.06, targetNdc * Math.tan(19 * DEG));
    const d = rr * Math.cos(alpha) + rr * Math.sin(alpha) / tanBeta;
    return THREE.MathUtils.clamp(d, 1.42, 4.9);
  }

  /* ---------- bay tới ---------- */
  let tween = null;
  const easeInOut = (t) => t < .5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;

  function flyTo(anchor, dist, dur = 900) {
    // Freeze residual drag/spin before computing the destination. Otherwise the
    // globe can keep rotating after the camera has been aimed at the old center.
    inertiaSpeed = 0;
    S.spin = false;
    const orientation = world.quaternion.clone();
    tween = {
      t0: performance.now(), dur,
      from: camera.position.clone(),
      to: llv(anchor.lat, anchor.lon, dist).applyQuaternion(orientation),
    };
    S.dirty = true;
  }

  function flyCountry(f, m) {
    const fit = fitCountry(m, f);
    const base = distanceForFit(fit.ang, .50);
    flyTo(fit.anchor, THREE.MathUtils.clamp(base, 1.55, isMobile ? 4.2 : 3.95), 960);
  }

  function flyContinent(m) {
    const fit = fitContinent(m);
    const base = distanceForFit(Math.min(fit.ang, 78 * DEG), isMobile ? .40 : .42);
    flyTo(fit.anchor, Math.max(base, isMobile ? 2.55 : 2.35), 860);
  }

  function resetView() {
    S.selected = null;
    S.selectedIso = null;
    S.spin = false;
    applyFocus();
    tween = {
      t0: performance.now(), dur: 650,
      from: camera.position.clone(), to: new THREE.Vector3(0, 0, fitDistance()),
      worldFrom: world.quaternion.clone(),
      worldTo: new THREE.Quaternion(),
    };
    inertiaSpeed = 0;
    S.dirty = true;
  }
/* ============================================================================
   TƯƠNG TÁC — kéo để xoay (trackball), 2 ngón để phóng, chạm để chọn.
   Dùng trackball trên tâm cầu cho cảm giác xoay tự nhiên trên màn cảm ứng,
   kèm quán tính bằng trục + tốc độ giảm dần.
   ========================================================================== */
  const ray = new THREE.Raycaster();
  const ptr = new THREE.Vector2();
  const pointers = new Map();
  const inertiaAxis = new THREE.Vector3(0, 1, 0);
  let inertiaSpeed = 0, trackPrev = null, tap = null, pinch = 0, dragging = false;
  const arcSphere = new THREE.Sphere(new THREE.Vector3(0, 0, 0), 1.07);
  const arcTmp = new THREE.Vector3();

  // Cache khung hình canvas: tránh getBoundingClientRect mỗi sự kiện
  // (gây layout thrash liên tục trên màn 120Hz của Find N5).
  let rect = { left: 0, top: 0, width: 1, height: 1 };
  function refreshRect() { rect = renderer.domElement.getBoundingClientRect(); }
  refreshRect();

  function trackballVec(x, y) {
    ptr.x = ((x - rect.left) / rect.width) * 2 - 1;
    ptr.y = -((y - rect.top) / rect.height) * 2 + 1;
    ray.setFromCamera(ptr, camera);
    const hit = ray.ray.intersectSphere(arcSphere, arcTmp);
    return hit ? hit.clone().normalize() : null;
  }

  function rotateTrack(a, b) {
    if (!a || !b) return;
    const angle = Math.acos(THREE.MathUtils.clamp(a.dot(b), -1, 1));
    if (angle < 1e-5) return;
    const axis = a.clone().cross(b);
    if (axis.lengthSq() < 1e-10) return;
    axis.normalize();
    // Giới hạn góc mỗi bước để tránh nhảy quay khi ngón chạm rất nhanh.
    world.quaternion.premultiply(
      new THREE.Quaternion().setFromAxisAngle(axis, Math.min(angle, .11))).normalize();
    inertiaAxis.copy(axis);
    inertiaSpeed = Math.min(angle * .56, .040);
    S.dirty = true;
  }

  function setDistance(d) {
    camera.position.setLength(THREE.MathUtils.clamp(d, 1.42, 6.6));
    camera.lookAt(0, 0, 0);
    S.dirty = true;
  }

  /** Chạm màn hình -> lat/lon, bằng cách raycast vào mặt nước. */
  function surfaceLonLat(x, y) {
    ptr.x = ((x - rect.left) / rect.width) * 2 - 1;
    ptr.y = -((y - rect.top) / rect.height) * 2 + 1;
    ray.setFromCamera(ptr, camera);
    const hit = ray.intersectObject(ocean, false)[0];
    if (!hit) return null;
    const local = world.worldToLocal(hit.point.clone()).normalize();
    return {
      lat: Math.asin(local.y) / DEG,
      lon: Math.atan2(-local.z, local.x) / DEG,
    };
  }

  function hitCountry(x, y) {
    const ll = surfaceLonLat(x, y);
    if (!ll) return null;
    // featureContains đã có bbox prefilter nên quét 241 feature là rẻ.
    for (const f of db.features) {
      if (featureContains(f, ll.lon, ll.lat)) return f;
    }
    return null;
  }

  function endPointer(e) {
    const wasTap = tap && !dragging
      && Math.hypot(e.clientX - tap.x, e.clientY - tap.y) < 11
      && performance.now() - tap.t < 450 && pointers.size === 1;
    pointers.delete(e.pointerId);
    if (wasTap) {
      const f = hitCountry(e.clientX, e.clientY);
      if (f) select(f);
      else if (S.selected) clearSelection(true);
      inertiaSpeed = 0;
    }
    if (pointers.size < 2) pinch = 0;
    if (!pointers.size) { dragging = false; tap = null; trackPrev = null; }
    S.dirty = true;
  }

  const el = renderer.domElement;
  el.addEventListener('pointerdown', (e) => {
    el.setPointerCapture?.(e.pointerId);
    refreshRect();
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.size === 1) {
      tap = { x: e.clientX, y: e.clientY, t: performance.now() };
      dragging = false;
      trackPrev = trackballVec(e.clientX, e.clientY);
      inertiaSpeed = 0;
    } else if (pointers.size === 2) {
      const p = [...pointers.values()];
      pinch = Math.hypot(p[0].x - p[1].x, p[0].y - p[1].y);
      tap = null;
      trackPrev = null;
      inertiaSpeed = 0;
    }
    tween = null;
  }, { passive: true });

  el.addEventListener('pointermove', (e) => {
    const p = pointers.get(e.pointerId);
    if (!p) return;
    p.x = e.clientX; p.y = e.clientY;
    if (pointers.size === 1) {
      if (tap && Math.hypot(p.x - tap.x, p.y - tap.y) > 6) dragging = true;
      if (dragging) {
        const cur = trackballVec(p.x, p.y);
        rotateTrack(trackPrev, cur);
        trackPrev = cur;
      }
    } else if (pointers.size === 2) {
      const a = [...pointers.values()];
      const d = Math.hypot(a[0].x - a[1].x, a[0].y - a[1].y);
      if (pinch > 0) setDistance(camera.position.length() * (pinch / d));
      pinch = d;
      dragging = true;
      trackPrev = null;
      inertiaSpeed = 0;
    }
  }, { passive: true });

  el.addEventListener('pointerup', endPointer, { passive: true });
  el.addEventListener('pointercancel', endPointer, { passive: true });
  el.addEventListener('wheel', (e) => {
    e.preventDefault();
    setDistance(camera.position.length() * (e.deltaY > 0 ? 1.09 : .91));
  }, { passive: false });
/* ============================================================================
   API CHỌN QUỐC GIA + CHIẾU
   ========================================================================== */
  function select(f) {
    const m = metaFor(f);
    if (!m) return;
    if (S.selectedIso === m.cca3) {
      clearSelection(false);
      resetView();
      return;
    }
    S.selected = f;
    S.selectedIso = m.cca3;
    applyFocus();
    if (m.latlng?.length) startRipple(m.latlng[0], m.latlng[1]);
    flyCountry(f, m);
    onSelect?.(m, f);
  }

  function clearSelection(zoomOut = false) {
    const prev = S.selected ? metaFor(S.selected)
      : (S.selectedIso ? db.metaBy3.get(S.selectedIso) : null);
    S.selected = null;
    S.selectedIso = null;
    applyFocus();
    if (zoomOut && prev) flyContinent(prev);
    onSelect?.(null, null);
  }

  /** Bay tới một nước theo mã ISO3 (dùng cho tìm kiếm và hỏi đáp). */
  function goToIso(iso3) {
    const f = db.features.find(x => metaFor(x)?.cca3 === iso3);
    if (f) { select(f); return true; }
    return false;
  }

  /**
   * Đổi công tắc hiển thị. Trả về true nếu cần dựng lại lớp đất liền.
   * Tách chi tiết này ra để UI không phải biết bên trong globe.
   */
  function setLayer(key, value) {
    S[key] = value;
    switch (key) {
      case 'water':
        oceanMat.shininess = value ? 38 : 8;
        oceanMat.bumpScale = value ? .004 : 0;
        waterFresnel.visible = value;
        break;
      case 'atmo': atmosphere.visible = value; break;
      case 'geo': geoGroup.visible = value; break;
      case 'grid': gridGroup.visible = value; break;
      case 'scenery':
        scenery.group.visible = value;
        flightGroup.visible = value;
        if (!value && flight) stopFlight();
        break;
      case 'focus': applyFocus(); break;
      case 'relief':
        fitCacheCountry.clear();
        fitCacheContinent.clear();
        return false; // đất dựng lại bằng mesh, cảnh vật giữ nguyên
    }
    S.dirty = true;
    return false;
  }

  function setSpace(on) {
    sun.intensity = on ? 1.25 : .98;
    hemi.intensity = on ? .12 : .18;
    if (selectedBorder?.material?.uniforms?.uColor) {
      selectedBorder.material.uniforms.uColor.value.set(on ? 0x9fe8ff : 0xffffff);
    }
    S.dirty = true;
  }

  /**
   * Chiếu lat/lon ra toạ độ màn hình. Trả null nếu điểm nằm sau quả cầu
   * hoặc lệch ra ngoài khung — nhờ vậy nhãn không bao giờ lọt ra mép màn hình.
   * Dùng lại vector tạm để không cấp phát mỗi khung hình.
   */
  const _p = new THREE.Vector3(), _n = new THREE.Vector3(), _to = new THREE.Vector3();
  function project(lat, lon, r = 1.035) {
    _p.copy(llv(lat, lon, r)).applyQuaternion(world.quaternion);
    _n.copy(_p).normalize();
    _to.copy(camera.position).sub(_p).normalize();
    if (_n.dot(_to) < .08) return null;
    _p.project(camera);
    if (_p.z > 1 || Math.abs(_p.x) > .98 || Math.abs(_p.y) > .95) return null;
    return { x: (_p.x * .5 + .5) * innerWidth, y: (-_p.y * .5 + .5) * innerHeight };
  }

  function cameraDistance() { return camera.position.length(); }

  /** Bán kính đặt nhãn: luôn nổi trên lớp đất, nhãn được chọn nổi cao hơn. */
  function labelRadius(selected) {
    return landRadius() + (selected ? 0.045 : 0.030);
  }

  /** Vị trí đặt nhãn: ưu tiên tâm hình học (nằm thật trong nước). */
  function anchorFor(m) {
    if (!m) return null;
    const a = labelAnchor.get(m.cca3);
    if (a) return a;
    return m.latlng?.length ? { lat: m.latlng[0], lon: m.latlng[1] } : null;
  }
/* ---------- vòng lặp ---------- */
  let onFrame = null;
  let perfLast = 0, perfSum = 0, perfCount = 0, perfWindow = 0, prevT = 0;

  function frame(now) {
    requestAnimationFrame(frame);
    if (S.paused) { prevT = now; return; }
    if (isLowPower && now - lastRenderAt < targetFrameMs) return;
    lastRenderAt = now;

    const frameSeconds = prevT ? Math.max(0, (now - prevT) / 1000) : 1 / 60;
    const dt = Math.min(frameSeconds * 60, 3);
    prevT = now;

    if (S.scenery && scenery.group.visible) scenery.update(dt * .0167, now * .001, camera.position.length());

    if (flight) {
      flight.elapsed += frameSeconds;
      flight.t = Math.min(1, flight.elapsed / flight.duration);
      const direction = pathDirection(flight.a, flight.rotation, flight.angle, flight.t).normalize();
      const tangentStep = flight.t < .998 ? .002 : -.002;
      const tangentT = THREE.MathUtils.clamp(flight.t + tangentStep, 0, 1);
      const next = pathDirection(flight.a, flight.rotation, flight.angle, tangentT).normalize();
      const tangentLocal = (tangentStep > 0 ? next.sub(direction) : direction.clone().sub(next)).normalize();
      const radialLocal = direction.clone().normalize();
      const radial = radialLocal.clone().applyQuaternion(world.quaternion).normalize();
      const tangent = tangentLocal.clone().applyQuaternion(world.quaternion).normalize();
      const localPosition = direction.clone().multiplyScalar(1.035 + Math.sin(Math.PI * flight.t) * .17);
      const position = localPosition.clone().applyQuaternion(world.quaternion);
      aircraft.position.copy(localPosition);
      const rightLocal = new THREE.Vector3().crossVectors(radialLocal, tangentLocal).normalize();
      const upLocal = new THREE.Vector3().crossVectors(tangentLocal, rightLocal).normalize();
      aircraft.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(rightLocal, upLocal, tangentLocal));

      // Smoothly swing into a centered chase-camera orbit, then keep the plane
      // ahead of the camera with its nose pointing along the route.
      const chasePosition = position.clone().addScaledVector(radial, .52).addScaledVector(tangent, -1.08);
      flight.cameraBlend = Math.min(1, flight.cameraBlend + dt * .016667 / 1.25);
      const blend = easeInOut(flight.cameraBlend);
      const chaseDirection = chasePosition.clone().normalize();
      const cameraTurn = new THREE.Quaternion().setFromUnitVectors(flight.cameraStartDirection, chaseDirection)
        .slerp(new THREE.Quaternion(), 1 - blend);
      const cameraDirection = flight.cameraStartDirection.clone().applyQuaternion(cameraTurn).normalize();
      const cameraDistance = flight.cameraStartDistance + (chasePosition.length() - flight.cameraStartDistance) * blend;
      camera.position.copy(cameraDirection.multiplyScalar(cameraDistance));
      if (flight.cameraBlend >= 1) {
        camera.position.lerp(chasePosition, 1 - Math.exp(-dt * .016667 * 7));
      }
      camera.lookAt(position.clone().addScaledVector(tangent, .14));

      const endIndex = flight.t * flightPathSamples;
      const fullPoints = Math.floor(endIndex);
      let vertexCount = 0;
      for (let i = 0; i <= fullPoints; i++) {
        const point = flight.points[i];
        const offset = vertexCount++ * 3;
        flight.trailPositions[offset] = point.x;
        flight.trailPositions[offset + 1] = point.y;
        flight.trailPositions[offset + 2] = point.z;
      }
      if (fullPoints < flightPathSamples) {
        const fraction = endIndex - fullPoints;
        const point = flight.points[fullPoints].clone().lerp(flight.points[fullPoints + 1], fraction);
        const offset = vertexCount++ * 3;
        flight.trailPositions[offset] = point.x;
        flight.trailPositions[offset + 1] = point.y;
        flight.trailPositions[offset + 2] = point.z;
      }
      flight.trail.geometry.attributes.position.needsUpdate = true;
      flight.trail.geometry.setDrawRange(0, vertexCount);
      S.dirty = true;
      if (flight.t >= 1) {
        flight = null;
        aircraft.visible = false;
      }
    } else if (tween) {
      const t = Math.min(1, (now - tween.t0) / tween.dur);
      const eased = easeInOut(t);
      camera.position.lerpVectors(tween.from, tween.to, eased);
      if (tween.worldFrom && tween.worldTo) world.quaternion.slerpQuaternions(tween.worldFrom, tween.worldTo, eased);
      camera.lookAt(0, 0, 0);
      if (t >= 1) tween = null;
      S.dirty = true;
    } else if (!dragging) {
      // Nhân với dt để tốc độ không đổi giữa màn 60Hz và 120Hz.
      if (inertiaSpeed > .000025) {
        world.quaternion.premultiply(
          new THREE.Quaternion().setFromAxisAngle(inertiaAxis, inertiaSpeed * dt)).normalize();
        inertiaSpeed *= Math.pow(.90, dt);
        S.dirty = true;
      } else inertiaSpeed = 0;
      if (S.spin) {
        world.quaternion.premultiply(
          new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), .00082 * dt)).normalize();
        S.dirty = true;
      }
    }

    for (const mat of dashMaterials) {
      if (mat?.uniforms?.uTime) { mat.uniforms.uTime.value = now * .001; S.dirty = true; }
    }
    waterFresnel.material.uniforms.uTime.value = now * .001;

    if (rippleOn) {
      const k = (now - rippleStart) / 1100;
      if (k >= 1) { rippleOn = false; ripple.visible = false; }
      else {
        ripple.scale.setScalar(1 + k * 9);
        rippleMat.opacity = (1 - k) * .8;
        S.dirty = true;
      }
    }

    /* Governor độ phân giải: hạ DPR khi khung hình chậm, nâng lại khi dư.
       Đo trung bình trên cửa sổ ~2.2s để không dao động liên tục. */
    if (perfLast) { const d = now - perfLast; if (d < 120) { perfSum += d; perfCount++; } }
    perfLast = now;
    if (!perfWindow) perfWindow = now;
    if (now - perfWindow > 2200 && perfCount > 25) {
      const avg = perfSum / perfCount;
      let next = curDpr;
      if (avg > targetFrameMs * 1.2) next = Math.max(dprMin, curDpr - .10);
      else if (avg < targetFrameMs * .85) next = Math.min(Math.min(devicePixelRatio || 1, dprMax), curDpr + .06);
      if (Math.abs(next - curDpr) > .025) {
        curDpr = next;
        renderer.setPixelRatio(curDpr);
        renderer.setSize(innerWidth, innerHeight, false);
        S.dirty = true;
      }
      perfSum = 0; perfCount = 0; perfWindow = now;
    }

    renderer.render(scene, camera);
    if (onFrame) onFrame(S);
    S.dirty = false;
  }
  requestAnimationFrame(frame);

  function resize() {
    camera.aspect = innerWidth / innerHeight;
    camera.updateProjectionMatrix();
    renderer.setPixelRatio(curDpr);
    renderer.setSize(innerWidth, innerHeight, false);
    refreshRect();
    S.dirty = true;
  }
  addEventListener('resize', resize, { passive: true });
  addEventListener('orientationchange', () => setTimeout(resize, 120), { passive: true });

  // Gọi resize một lần ngay khi khởi tạo. Bắt buộc: camera.aspect mặc định là 1,
  // nếu không gọi thì quả cầu sẽ bị bóp dẹt thành hình bầu dục ở lần vẽ đầu.
  resize();

  // Tạm dừng khi tab ẩn / app vào nền. Trên điện thoại đây là nguồn hao pin
  // lớn nhất, vì vòng rAF vẫn chạy 60 lần/giây dù người dùng không nhìn.
  document.addEventListener('visibilitychange', () => {
    S.paused = document.hidden;
    if (!document.hidden) { prevT = 0; S.dirty = true; }
  });

  return {
    state: S,
    buildLand, select, clearSelection, goToIso, flyContinent, flyCountry,
    startFlight, stopFlight, recenterFlight,
    get flightProgress() { return flight?.t ?? null; },
    get flightDurationSeconds() { return flight?.duration ?? null; },
    setLayer, setSpace, resetView, resize, refreshRect,
    project, cameraDistance, metaFor, startRipple, fitDistance, anchorFor, labelRadius,
    get iso() { return S.selectedIso; },
    set onFrame(fn) { onFrame = fn; },
  };
}
