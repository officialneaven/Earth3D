/* ============================================================================
   palette.js — bảng màu theo ĐỊA HIỂU (terrain-based).
   Nguyên tắc: xanh lá cho vùng rừng/đồng cỏ, vàng cho sa mạc/arid,
   thay vì theo châu lục. Màu vẫn đủ khác nhau giữa các nước lân cận.
   ========================================================================== */

import { db } from './data.js';

export const LEGEND_VI = {
  forest: 'Rừng/Đồng cỏ',
  arid: 'Sa mạc/Arid',
  grassland: 'Đồng cỏ',
  unknown: 'Khác',
};

/* Hue ranges cho từng terrain type:
   - Forest: xanh lá (hue 95-139)
   - Arid: vàng/cam (hue 23-44)
   - Grassland: xanh lá nhạt (hue 48-94)
   - Unknown: màu trung tính */
const TERRAIN_HUES = {
  forest: [95, 139],    // Green
  arid: [23, 44],      // Yellow/orange
  grassland: [48, 94],  // Light green
  unknown: [32, 40],    // Neutral
};

export const UNKNOWN_REGION = '__other';
const SHADES = 10;
const HUE_STEP = 3;   // gcd(3,10)=1 nên 10 sắc độ phủ đều cả khoảng

export const palette = [];
export const paletteHue = [];
export const terrainStart = new Map();  // terrain -> starting index in palette

/* Xác định terrain type cho từng quốc gia dựa trên forest % (WB indicator).
   - Forest: >= 30% → xanh lá rừng
   - Arid: <= 10% → sa mạc/khô cằn
   - Grassland: 10-30% → đồng cỏ */
function classifyTerrain(iso) {
  const forestRec = db.wb?.forest?.get?.(iso);
  const v = forestRec?.v;
  if (v == null) return 'unknown';
  if (v >= 30) return 'forest';
  if (v <= 10) return 'arid';
  return 'grassland';
}

/* Khởi tạo terrain palette - phải gọi sau khi db đã được load */
export function initPaletteFromDB() {
  // Reset palette
  palette.length = 0;
  paletteHue.length = 0;
  terrainStart.clear();

  // Chỉ xây dựng palette nếu db đã có dữ liệu
  if (!db || !db.metaBy3 || !db.wb?.forest) {
    // Thêm màu mặc định cho UNKNOWN_REGION khi thiếu dữ liệu
    const unknownStart = palette.length;
    terrainStart.set(UNKNOWN_REGION, unknownStart);
    for (let i = 0; i < SHADES; i++) {
      const h = (32 + ((i * 3) % SHADES) * 2 + 360) % 360;
      palette.push(`hsl(${h.toFixed(1)},10%,${(60 + i * 2).toFixed(0)}%)`);
      paletteHue.push(h);
    }
    return;
  }

  // Xác định terrain cho từng quốc gia và xây dựng palette
  const terrainSet = new Set();
  for (const [iso] of db.metaBy3) {
    terrainSet.add(classifyTerrain(iso));
  }

  for (const terrain of Object.keys(TERRAIN_HUES)) {
    const [h0, h1] = TERRAIN_HUES[terrain];
    const startIdx = palette.length;
    terrainStart.set(terrain, startIdx);

    for (let i = 0; i < SHADES; i++) {
      const h = (h0 + (h1 - h0) * (((i * HUE_STEP) % SHADES) / (SHADES - 1)) + 360) % 360;
      // Độ sáng: forest đậm hơn, arid sáng hơn, grassland trung bình
      let sat, l;
      if (terrain === 'forest') {
        sat = 68 + ((i * 5) % 3) * 8;
        l = 43 + (i / (SHADES - 1)) * 31 + (i % 2 ? 2.5 : -2.5);
      } else if (terrain === 'arid') {
        sat = 80 + (i % 2 ? 8 : 4);
        l = 50 + (i / (SHADES - 1)) * 25;
      } else if (terrain === 'grassland') {
        sat = 55 + ((i * 3) % 5) * 10;
        l = 40 + (i / (SHADES - 1)) * 28 + (i % 2 ? 2 : -2);
      } else {
        sat = 10;
        l = 60 + (i * 2);
      }
      palette.push(`hsl(${h.toFixed(1)},${sat}%,${Math.max(30, Math.min(94, l)).toFixed(0)}%)`);
      paletteHue.push(h);
    }
  }

  // Add unknown region colors at the end
  const unknownStart = palette.length;
  terrainStart.set(UNKNOWN_REGION, unknownStart);
  for (let i = 0; i < SHADES; i++) {
    const h = (32 + ((i * 3) % SHADES) * 2 + 360) % 360;
    palette.push(`hsl(${h.toFixed(1)},10%,${(60 + i * 2).toFixed(0)}%)`);
    paletteHue.push(h);
  }
}

/* Gán màu cho từng feature theo thuật toán tham lam:
 * duyệt nước có nhiều hàng xóm nhất trước, mỗi nước chọn sắc trong họ terrain
 * của nó sao cho khác hue với hàng xóm và ít dùng nhất.
 */
export function assignColors(topo, geo, terrainOfFn) {
  const geoms = topo.objects.countries.geometries || [];
  const neighbors = topojson.neighbors(geoms);
  const used = new Array(palette.length).fill(0);
  const assigned = new Array(geoms.length).fill(-1);
  const idx = new Map();

  const hash = (s) => {
    let h = 2166136261 >>> 0;
    for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
    return h >>> 0;
  };
  const hueDist = (a, b) => { const d = Math.abs(a - b) % 360; return Math.min(d, 360 - d); };

  const order = geoms.map((g, i) => ({ i, id: String(g.id), d: neighbors[i]?.length || 0 }))
    .sort((a, b) => b.d - a.d);

  for (const it of order) {
    const taken = (neighbors[it.i] || []).map(n => assigned[n]).filter(x => x >= 0);
    const terrain = terrainOfFn(it.i);
    const base = terrainStart.get(terrain) ?? terrainStart.get(UNKNOWN_REGION);
    const minUse = Math.min(...used);
    let best = -1, bestScore = -1e9;
    for (let k = 0; k < SHADES; k++) {
      const c = base + k;
      if (taken.includes(c)) continue;
      const minHue = taken.length ? Math.min(...taken.map(n => hueDist(paletteHue[c], paletteHue[n]) + Math.abs(c % SHADES - n % SHADES) * 5)) : 180;
      const jitter = ((hash(it.id + '_' + c) % 1000) / 1000) * 2.5;
      const score = minHue * 1.35 - (used[c] - minUse) * 13 + jitter;
      if (score > bestScore) { bestScore = score; best = c; }
    }
    if (best < 0) best = base + (hash(it.id) % SHADES);
    assigned[it.i] = best;
    used[best]++;
    idx.set(it.id, best);
  }
  return idx;
}

/* Export contStart as alias for terrainStart for backward compatibility */
export const contStart = terrainStart;