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
import { createGroundSampler } from './ground.js';
import { createScenery } from './scenery.js';
import { createFlight } from './flight.js';
import { BufferGeometryUtils } from '../vendor/BufferGeometryUtils.js';
import { simplifyTopology, localFrame, llv, polygonParts, normRing, featureContains } from './geo.js';
import { palette, assignColors, contStart, terrainStart, UNKNOWN_REGION, initPaletteFromDB } from './palette.js';
import { db } from './data.js';

const OCEAN_R = 0.9975;
const DEG = Math.PI / 180;

function deviceProfile() {
  const isMobile = matchMedia('(max-width:760px)').matches
    || /Android|iPhone|iPad|iPod/i.test(navigator.userAgent)
    || (navigator.maxTouchPoints || 0) > 0;
  const cpuThreads = Number(navigator.hardwareConcurrency) || 8;
  const deviceMemory = Number(navigator.deviceMemory) || 0;
  const isLowPower = (cpuThreads <= 4 || (deviceMemory > 0 && deviceMemory <= 4));
  return {isMobile,isLowPower};
}

export function prepareMap(topo) {
  const {isMobile,isLowPower}=deviceProfile();
  return isLowPower || isMobile ? simplifyTopology(topo,isLowPower ? .035 : .018) : topo;
}

export function createGlobe({stage,onSelect}) {
  const {isMobile,isLowPower}=deviceProfile();
  const targetFrameMs = isLowPower ? 1000 / 30 : 1000 / 60;
  let lastRenderAt = 0;

  /* ---------- trạng thái dùng chung ---------- */
  const S = {
    relief: true, atmo: true, geo: true, grid: false,
    labels: true, focus: true, inland: true, water: true, spin: false, scenery: true,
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
    const R = 1.04, m = innerHeight < 500 ? .65 : .755;
    const halfFov = Math.tan(19 * DEG);
    const dV = R / (m * halfFov);
    const dH = R / (m * halfFov * Math.max(.4, camera.aspect));
    return THREE.MathUtils.clamp(Math.max(dV, dH), 1.45, 10);
  }
  camera.position.set(0, 0, fitDistance());

  // Limit total framebuffer pixels as well as DPR on large foldable displays.
  const pixelBudget = isLowPower ? 900000 : isMobile ? 1800000 : 2700000;
  const maxRatio = () => Math.min(devicePixelRatio || 1, isLowPower ? 1 : isMobile ? 1.35 : 2,
    Math.sqrt(pixelBudget / Math.max(1,innerWidth*innerHeight)));
  let dprMax = maxRatio(), curDpr = dprMax;

  const renderer = new THREE.WebGLRenderer({
    antialias: !isMobile && !isLowPower && innerWidth*innerHeight<2100000, powerPreference: 'high-performance', alpha: true,
  });
  renderer.setClearColor(0x000000, 0);
  renderer.outputEncoding = THREE.sRGBEncoding;
  renderer.toneMappingExposure = .92;
  stage.appendChild(renderer.domElement);
  renderer.domElement.addEventListener('webglcontextrestored',()=>{ S.dirty=true; });

  const world = new THREE.Group();
  const homeView = localFrame(19,105).invert();
  world.quaternion.copy(homeView);
  scene.add(world);
  const waterGroup = new THREE.Group(), landGroup = new THREE.Group();
  const envGroup = new THREE.Group(), overlayGroup = new THREE.Group();
  world.add(waterGroup, landGroup, envGroup, overlayGroup);

  /* Cùng hệ tọa độ với địa hình. */
  let ground;
  const scenery = createScenery({
    getSurfaceRadius: () => landRadius(),
    sampleGround: (...args) => ground(...args),
    lowPower: isLowPower, mapLevel: isLowPower ? 2 : isMobile ? 1 : 0,
  });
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
  const wave = isLowPower ? null : waveTexture(512);
  const oceanMat = new THREE.MeshPhongMaterial({
    color: 0x05346e, specular: 0x000000, shininess: 700, bumpMap: wave, bumpScale: .004,
  });
  const ocean = new THREE.Mesh(
    new THREE.SphereGeometry(OCEAN_R, isMobile ? 72 : 104, isMobile ? 48 : 72), oceanMat);
  waterGroup.add(ocean);

  const waterFresnel = new THREE.Mesh(
    ocean.geometry.clone().scale(1.001,1.001,1.001),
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
  scene.add(new THREE.AmbientLight(0xffffff, .43));
  const hemi = new THREE.HemisphereLight(0xfffbf3, 0x7a7167, .18);
  scene.add(hemi);
  const sun = new THREE.DirectionalLight(0xffffff, .66);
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
  const MAX_DEPTH = 12;

  function countryGeometry(f, radius) {
    const pos = [], norm = [];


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
          norm.push(v.x/radius,v.y/radius,v.z/radius);
        }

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
    const add = line => {
      let previous = null;
      for (let i=0;i<line.length;i++) {
        const top=llv(line[i][1],line[i][0],r1);
        // Simplify only the vertical skirt on small devices, never the shoreline.
        if (isLowPower && previous && i<line.length-1 && previous.distanceToSquared(top)<.000004) continue;
        const bottom=top.clone().multiplyScalar(r0/r1);
        const o=pos.length/3;
        pos.push(bottom.x,bottom.y,bottom.z,top.x,top.y,top.z);
        if(previous)idx.push(o-2,o,o-1,o-1,o,o+1);
        previous=top;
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
  // Sample inland water in globe-local coordinates, directly on the land
  // triangles. There is no second shell to float or flicker at grazing angles.
  const waterSize = isLowPower || isMobile ? 2048 : 4096;
  const inland = new THREE.TextureLoader().load(
    new URL('./textures/inland-' + waterSize + '.png', import.meta.url).href,
    () => { S.dirty = true; });
  inland.wrapS = THREE.RepeatWrapping;
  const inlandVisible = { value: 1 };
  function landMaterial() {
    const material = new THREE.MeshLambertMaterial({ vertexColors: true });
    material.onBeforeCompile = shader => {
      shader.uniforms.inland = { value: inland };
      shader.uniforms.inlandVisible = inlandVisible;
      shader.vertexShader = 'varying vec3 mapPoint;\n' + shader.vertexShader.replace(
        '#include <begin_vertex>', '#include <begin_vertex>\nmapPoint = position;');
      shader.fragmentShader = 'varying vec3 mapPoint; uniform sampler2D inland; uniform float inlandVisible;\n'
        + shader.fragmentShader.replace('#include <color_fragment>', `#include <color_fragment>
        vec3 p = normalize(mapPoint);
        vec2 uvWater = vec2(.5 + atan(-p.z, p.x) / 6.2831853, .5 + asin(clamp(p.y,-1.,1.)) / 3.14159265);
        float coverage = texture2D(inland, uvWater).r * inlandVisible;
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.014,.34,.63), smoothstep(.025,.66,coverage));`);
    };
    return material;
  }

  let surface = null, builtRadius = 1;
  const ranges = [];
  let coastWall = null, coastLine = null, borderLine = null, selectedBorder = null;
  const labelAnchor = new Map();
  const fitCacheCountry = new Map(), fitCacheContinent = new Map();

  /* metaFor nhận một "feature" của TopoJSON. Nhiều chỗ gọi với giá trị có thể
     là undefined (vd. mesh chưa gán feature), nên phải phòng vệ. */
  const metaFor = (f) =>
    (f == null ? null : db.metaByNum.get(String(f.id).padStart(3, '0'))) || null;

  function disposeLand() {
    if (surface) {
      landGroup.remove(surface);
      surface.geometry.dispose();
      surface.material.dispose();
      surface = null;
    }
    ranges.length = 0;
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

    /* Bảng màu theo địa hình — phải tính trước khi tạo mesh. */
    const geoms = db.topo50.objects.countries.geometries || [];
    // Khởi tạo palette theo terrain nếu chưa
    if (!terrainStart || terrainStart.size === 0) initPaletteFromDB();
    const terrainOf = (i) => {
      const m = db.metaByNum.get(String(geoms[i]?.id).padStart(3, '0'));
      if (!m) return UNKNOWN_REGION;
      if ((m?.name?.common || '') === 'Antarctica') return 'forest';
      const iso = m?.cca3;
      if (!iso) return UNKNOWN_REGION;
      const forestRec = db.wb?.forest?.get?.(iso);
      const v = forestRec?.v;
      if (v == null) return 'unknown';
      if (v >= 30) return 'forest';
      if (v <= 10) return 'arid';
      return 'grassland';
    };
    const colorIdx = assignColors(db.topo50, geoms, terrainOf);

    let n = 0, offset = 0;
    const chunks = [];
    builtRadius = radius;
    landGroup.scale.setScalar(1);
    for (const f of db.features) {
      const geom = countryGeometry(f, radius);
      if (!geom.getAttribute('position').count) continue;
      const count = geom.attributes.position.count;
      const base = new THREE.Color(palette[colorIdx.get(String(f.id)) ?? contStart.get('Europe')]).convertSRGBToLinear();
      ranges.push({ start:offset, end:offset+count, base, f });
      offset += count;
      chunks.push(geom);

      const m = metaFor(f);
      if (m) { const a = featureAnchor(f); if (a) labelAnchor.set(m.cca3, a); }

      if (++n % 24 === 0) {
        S.dirty = true;
        await new Promise(r => setTimeout(r, 0));
        onTick?.(n / db.features.length);
      }
    }

    // Territories without a separate polygon still have a position in the
    // country catalog. Use it for navigation without creating fictitious land.
    for(const m of db.metaBy3.values()){
      if(!labelAnchor.has(m.cca3) && m.latlng?.length===2) {
        labelAnchor.set(m.cca3,{lat:m.latlng[0],lon:m.latlng[1]});
      }
    }
    const geometry = BufferGeometryUtils.mergeBufferGeometries(chunks);
    geometry.setAttribute('color',new THREE.Uint8BufferAttribute(new Uint8Array(offset*3),3,true));
    for (const chunk of chunks) chunk.dispose();
    surface = new THREE.Mesh(geometry,landMaterial());
    ground = createGroundSampler(geometry.attributes.position, ranges, builtRadius, f => metaFor(f)?.cca3);
    surface.renderOrder = 2;
    landGroup.add(surface);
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
    borderLine.computeLineDistances();
    borderLine.renderOrder = 4;
    landGroup.add(borderLine);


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
      .then(() => { S.dirty = true; });
    return sceneryPromise;
  }

  /* ---------- aircraft route and follow-camera ---------- */
  const flights = createFlight(world,camera);
  function startFlight(from,to) {
    if (!flights.start(featureAnchor(from),featureAnchor(to),to)) return false;
    aim(zoomDistance(), 90);
    inertiaSpeed = 0;
    S.spin = false;
    tween = null;
    S.dirty = true;
    return true;
  }
  function stopFlight() {
    flights.stop();
    resetView();
  }
  function recenterFlight() { return flights.recenter(); }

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
    latLine(0, 0xffb335, .65, true, 1.01),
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
    if (f.id === '010') return {lat:-83,lon:0};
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
      if (pd < 0) continue;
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
    const dim = !!(S.selected && S.focus);
    if (surface) {
      const colors = surface.geometry.attributes.color;
      const muted = new THREE.Color(0xcfc6bb).convertSRGBToLinear();
      for (const {start,end,base,f} of ranges) {
        const color = dim && f !== S.selected ? muted : base;
        const r = color.r*255, g = color.g*255, b = color.b*255;
        for(let i=start*3;i<end*3;i+=3) {
          colors.array[i]=r; colors.array[i+1]=g; colors.array[i+2]=b;
        }
      }
      colors.needsUpdate = true;
    }
    if (coastWall) coastWall.visible = !dim && S.relief;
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
    const r = landRadius() + 0.0028;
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
    // Distant dependencies should not force a mainland view back to world scale.
    const mainland = polygonParts(f).find(poly=>featureContains({geometry:{type:'Polygon',coordinates:poly}},anc.lon,anc.lat));
    const scope = mainland && ['USA','FRA','RUS','AUS','NOR','DNK'].includes(m?.cca3)
      ? {geometry:{type:'Polygon',coordinates:mainland}} : f;
    for (const v of sampleVectors(scope,120)) maxA=Math.max(maxA,c.angleTo(v));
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
  // Arc in the north/south vertical plane through the selected surface
  // point. Keep the old zoom scale (equivalent overhead camera distance).
  let viewAngle = 90;
  const pivot = () => landRadius() + .003;
  const zoomDistance = () => pivot() + Math.hypot(camera.position.y, camera.position.z - pivot());
  function aim(distance, degrees) {
    viewAngle = degrees;
    const pitch = (90 - degrees) * DEG;
    const r = pivot(), arm = distance - r;
    camera.position.set(0, -arm * Math.sin(pitch), r + arm * Math.cos(pitch));
    // Explicit rotation avoids a lookAt singularity at the two horizons.
    // Turn the screen upright as we pass over the country. The optical
    // axis stays on the same point while the horizon changes sides.
    const roll = Math.PI * THREE.MathUtils.smoothstep(degrees, 90, 120);
    camera.rotation.set(pitch, 0, roll);
    camera.updateMatrixWorld();
    S.dirty = true;
  }

  function finishCountryView() {
    if (!tween || !S.selectedIso) return;
    world.quaternion.copy(tween.worldTo);
    aim(tween.to, tween.toAngle);
    tween = null;
  }

  function setViewAngle(degrees) {
    if (!S.selectedIso || flights.current || !Number.isFinite(degrees)) return;
    const angle = THREE.MathUtils.clamp(degrees, 0, 180);
    finishCountryView();
    aim(zoomDistance(), angle);
    inertiaSpeed = 0;
    S.spin = false;
  }

  const easeInOut = (t) => t < .5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;

  function flyTo(anchor, dist, dur = 900, angle = 90) {
    inertiaSpeed = 0;
    S.spin = false;
    flights.stop();
    // Rotate the geographic frame instead of interpolating a chord through Earth.
    tween = {
      t0:performance.now(), dur, from:zoomDistance(), to:dist, fromAngle:viewAngle, toAngle:angle,
      worldFrom:world.quaternion.clone(), worldTo:localFrame(anchor.lat,anchor.lon).invert(),
    };
    S.dirty = true;
  }

  function islandDistance(anchor) {
    const target = llv(anchor.lat, anchor.lon);
    for (const {spec,entry} of scenery.landmarks?.props || []) {
      if (!['island','volcano'].includes(spec.model)) continue;
      if (target.angleTo(llv(spec.lat,spec.lon)) < 2*DEG) {
        return 1 + entry.height * spec.scale * 4.9 / Math.min(1, camera.aspect);
      }
    }
    return 1.42;
  }

  function flyCountry(f, m) {
    const fit = fitCountry(m, f);
    const base = distanceForFit(fit.ang, .68*Math.min(1,camera.aspect));
    flyTo(fit.anchor, THREE.MathUtils.clamp(base, islandDistance(fit.anchor), fitDistance()), 960, 45);
  }

  function flyContinent(m) {
    const fit = fitContinent(m);
    const base = distanceForFit(Math.min(fit.ang, 78 * DEG), isMobile ? .40 : .42);
    flyTo(fit.anchor, Math.max(base, isMobile ? 2.55 : 2.35), 860);
  }

  function resetView() {
    flights.stop();
    S.selected = null;
    S.selectedIso = null;
    S.spin = false;
    applyFocus();
    tween = {
      t0: performance.now(), dur: 650,
      from: zoomDistance(), to: fitDistance(), fromAngle: viewAngle, toAngle: 90,
      worldFrom: world.quaternion.clone(),
      worldTo: homeView,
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
    arcSphere.radius = landRadius();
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

  function zoomAt(x,y,ratio,oldX=x,oldY=y) {
    if (flights.current || !Number.isFinite(ratio)) return;
    finishCountryView();
    tween = null;
    inertiaSpeed = 0;
    const before = trackballVec(oldX,oldY);
    const distance = THREE.MathUtils.clamp(1+(zoomDistance()-1)*ratio,S.selectedIso ? 1.24 : 1.42,Math.max(6.6,fitDistance()));
    aim(distance, viewAngle);
    const after = trackballVec(x,y);
    if(before && after) world.quaternion.premultiply(new THREE.Quaternion().setFromUnitVectors(before,after)).normalize();
    S.dirty = true;
  }

  function surfaceLonLat(x, y) {
    ptr.x = ((x - rect.left) / rect.width) * 2 - 1;
    ptr.y = -((y - rect.top) / rect.height) * 2 + 1;
    ray.setFromCamera(ptr, camera);
    arcSphere.radius = landRadius();
    const hit = ray.ray.intersectSphere(arcSphere,arcTmp);
    if (!hit) return null;
    const local = world.worldToLocal(hit.clone()).normalize();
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
    const wasTap = e.type === 'pointerup' && tap && !dragging
      && Math.hypot(e.clientX - tap.x, e.clientY - tap.y) < 11
      && performance.now() - tap.t < 450 && pointers.size === 1;
    pointers.delete(e.pointerId);
    if (wasTap) {
      const f = hitCountry(e.clientX, e.clientY);
      if (f) select(f);
      else if (S.selectedIso) clearSelection(true);
      inertiaSpeed = 0;
    }
    if (pointers.size < 2) pinch = 0;
    if (pointers.size === 1) {
      const remaining = pointers.values().next().value;
      trackPrev = trackballVec(remaining.x,remaining.y);
    }
    if (!pointers.size) { dragging = false; tap = null; trackPrev = null; }
    S.dirty = true;
  }

  const el = renderer.domElement;
  el.addEventListener('pointerdown', (e) => {
    if(flights.current)return;
    finishCountryView();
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
    const dx=e.clientX-p.x, dy=e.clientY-p.y;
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
      const x=(a[0].x+a[1].x)/2, y=(a[0].y+a[1].y)/2;
      if(pinch>2 && d>2) zoomAt(x,y,pinch/d,x-dx/2,y-dy/2);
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
    refreshRect();
    zoomAt(e.clientX,e.clientY,Math.exp(THREE.MathUtils.clamp(e.deltaY*(e.deltaMode ? .04 : .0016),-.42,.42)));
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
    const anchor=anchorFor(m);
    if (anchor) startRipple(anchor.lat,anchor.lon);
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
    else if (!flights.current) {
      tween = null;
      aim(Math.max(1.42, zoomDistance()), 90);
    }
    onSelect?.(null, null);
  }

  /** Bay tới một nước theo mã ISO3 (dùng cho tìm kiếm và hỏi đáp). */
  function goToIso(iso3) {
    const f = db.features.find(x => metaFor(x)?.cca3 === iso3);
    if (f) { select(f); return true; }
    const m=db.metaBy3.get(iso3), anchor=labelAnchor.get(iso3);
    if (!m || !anchor) return false;
    if (S.selectedIso===iso3) {
      clearSelection(false);
      resetView();
      return true;
    }
    S.selected=null;
    S.selectedIso=iso3;
    applyFocus();
    flyTo(anchor,Math.max(1.5,islandDistance(anchor)),900,45);
    onSelect?.(m,null);
    return true;
  }

  /**
   * Đổi công tắc hiển thị. Trả về true nếu cần dựng lại lớp đất liền.
   * Tách chi tiết này ra để UI không phải biết bên trong globe.
   */
  function setLayer(key, value) {
    S[key] = value;
    switch (key) {
      case 'inland': inlandVisible.value = value ? 1 : 0; break;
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

        break;
      case 'focus': applyFocus(); break;
      case 'relief':
        fitCacheCountry.clear();
        fitCacheContinent.clear();
        if (coastWall) coastWall.visible = value && !(S.focus && S.selected);
        landGroup.scale.setScalar(landRadius()/builtRadius);
        if (S.selected) drawSelectedBorder(S.selected);
        break;
    }
    S.dirty = true;
    return false;
  }

  function setSpace(on) {
    sun.intensity = on ? .78 : .66;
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

  /** Bám sát mặt đất để nhãn không lệch khi phóng to. */
  function labelRadius() {
    return landRadius() + .002;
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
    if (S.paused || S.covered || !surface || renderer.getContext().isContextLost()) {
      prevT = now; perfLast = 0;
      return;
    }
    if (now - lastRenderAt < targetFrameMs - 1) return;
    lastRenderAt = Math.max(now - targetFrameMs*.5, lastRenderAt + targetFrameMs);

    const frameSeconds = prevT ? Math.max(0, (now - prevT) / 1000) : 1 / 60;
    const dt = Math.min(frameSeconds * 60, 3);
    prevT = now;


    if (flights.current) {
      const arrived = flights.update(Math.min(frameSeconds,.12));
      if (arrived) select(arrived);
      S.dirty = true;
    } else if (tween) {
      const t = Math.min(1, (now - tween.t0) / tween.dur);
      const eased = easeInOut(t);
      aim(THREE.MathUtils.lerp(tween.from, tween.to, eased),
        THREE.MathUtils.lerp(tween.fromAngle, tween.toAngle, eased));
      if (tween.worldFrom && tween.worldTo) world.quaternion.slerpQuaternions(tween.worldFrom, tween.worldTo, eased);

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
      if (mat?.uniforms?.uTime) { mat.uniforms.uTime.value = now * .001; }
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
    if (perfLast) { const d = now - perfLast; if (d < 1000) { perfSum += d; perfCount++; } }
    perfLast = now;
    if (!perfWindow) perfWindow = now;
    if (now - perfWindow > 2200 && perfCount > 5) {
      const avg = perfSum / perfCount;
      let next = curDpr;
      if (avg > targetFrameMs * 1.25) next = Math.max(Math.min(.65,dprMax*.72), curDpr*(avg>targetFrameMs*2 ? .8 : .9));
      else if (avg < targetFrameMs * 1.025) next = Math.min(dprMax,curDpr+.04);
      if (Math.abs(next - curDpr) > .025) {
        curDpr = next;
        renderer.setPixelRatio(curDpr);
        renderer.setSize(innerWidth, innerHeight, false);
        S.dirty = true;
      }
      perfSum = 0; perfCount = 0; perfWindow = now;
    }

    if (S.scenery) scenery.update(now*.001,S.selectedIso,labelAnchor.get(S.selectedIso),{camera,height:innerHeight});
    renderer.render(scene, camera);
    if (onFrame) onFrame(S);
    S.dirty = false;
  }
  requestAnimationFrame(frame);

  let previousHome = fitDistance();
  function resize() {
    const home = !S.selectedIso && Math.abs(camera.position.z-previousHome) < .001;
    const ratio=curDpr/dprMax;
    dprMax=maxRatio();
    curDpr=ratio*dprMax;
    camera.aspect = innerWidth / innerHeight;
    previousHome = fitDistance();
    if (home && !tween && !flights.current) camera.position.z=previousHome;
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
    get flightProgress() { return flights.current?.t ?? null; },
    get flightDurationSeconds() { return flights.current?.duration ?? null; },
    setLayer, setSpace, setViewAngle, resetView, resize, refreshRect,
    project, cameraDistance, metaFor, startRipple, fitDistance, anchorFor, labelRadius,
    modelActors: () => scenery.models?.actors || [],
    landmarks: () => scenery.landmarks?.props || [],
    renderInfo: () => ({
      angle: viewAngle, distance: zoomDistance(),
      calls: renderer.info.render.calls,
      triangles: renderer.info.render.triangles,
      geometries: renderer.info.memory.geometries,
      textures: renderer.info.memory.textures,
    }),
    get iso() { return S.selectedIso; },
    set onFrame(fn) { onFrame = fn; },
  };
}
