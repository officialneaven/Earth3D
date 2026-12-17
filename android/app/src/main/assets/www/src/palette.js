/* ============================================================================
   palette.js — bảng màu theo CHÂU LỤC.
   Nguyên tắc: mỗi châu một họ màu riêng, trong họ chia nhiều sắc độ.
   Nhờ vậy trẻ nhìn bản đồ là nhận ra "nước này ở châu nào" bằng mắt,
   không cần đọc chữ. Màu vẫn đủ khác nhau giữa các nước lân cận.
   ========================================================================== */

export const LEGEND_VI = {
  Africa: 'Châu Phi', Americas: 'Châu Mỹ', Asia: 'Châu Á',
  Europe: 'Châu Âu', Oceania: 'Châu Đại Dương', Antarctic: 'Nam Cực',
};

/* Khoảng hue hẹp và tách biệt cố ý: 6 châu luôn ra 6 họ màu rõ rệt.
   Châu Á chỉ quanh đỏ-hồng, không chạy sang xanh lá của Châu Phi. */
const HUES = {
  Africa: [23, 44], Americas: [95, 139], Asia: [345, 372],
  Europe: [273, 304], Oceania: [48, 65], Antarctic: [40, 55],
};

export const UNKNOWN_REGION = '__other';
const SHADES = 10;
const HUE_STEP = 3;   // gcd(3,10)=1 nên 10 sắc độ phủ đều cả khoảng, không bị dồn cục

export const palette = [];
const paletteHue = [];
export const contStart = new Map();

for (const reg of Object.keys(HUES)) {
  contStart.set(reg, palette.length);
  const [h0, h1] = HUES[reg];
  for (let i = 0; i < SHADES; i++) {
    const h = (h0 + (h1 - h0) * (((i * HUE_STEP) % SHADES) / (SHADES - 1)) + 360) % 360;
    // Nam Cực là mảng băng nên giữ sáng nhạt; các châu khác dùng màu đậm cho dễ nhìn.
    // Biên độ lightness phải RỘNG, nếu không Mỹ/Brazil/Canada sẽ ra cùng một sắc xanh nhạt.
    const sat = reg === 'Antarctic' ? 26 : 68 + ((i * 5) % 3) * 8;
    const l = reg === 'Antarctic' ? 92 : 43 + (i / (SHADES - 1)) * 31 + (i % 2 ? 2.5 : -2.5);
    palette.push(`hsl(${h.toFixed(1)},${sat}%,${Math.max(30, Math.min(94, l)).toFixed(0)}%)`);
    paletteHue.push(h);
  }
}

/* Nước không có "region" (đảo nhỏ vô danh) dùng nhóm riêng để vẫn tô màu được. */
for (let i = 0; i < SHADES; i++) {
  const h = (32 + ((i * 3) % SHADES) * 2 + 360) % 360;
  palette.push(`hsl(${h.toFixed(1)},10%,${(60 + i * 2).toFixed(0)}%)`);
  paletteHue.push(h);
}
contStart.set(UNKNOWN_REGION, palette.length - SHADES);

/**
 * Gán màu cho từng feature theo thuật toán tham lam:
 * duyệt nước có nhiều hàng xóm nhất trước, mỗi nước chọn sắc trong họ châu lục
 * của nó sao cho khác hue với hàng xóm và ít dùng nhất.
 */
export function assignColors(topo, geo, regionOf) {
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
    const base = contStart.get(regionOf(it.i)) ?? contStart.get(UNKNOWN_REGION);
    const minUse = Math.min(...used);
    let best = -1, bestScore = -1e9;
    for (let k = 0; k < SHADES; k++) {
      const c = base + k;
      if (taken.includes(c)) continue;
      const minHue = taken.length ? Math.min(...taken.map(n => hueDist(paletteHue[c], paletteHue[n]) + Math.abs(c % SHADES - n % SHADES) * 5)) : 180;
      // jitter tất định để bản đồ không đổi màu giữa các lần nạp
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
