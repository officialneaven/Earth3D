/* ============================================================================
   data.js — tải & chuẩn hoá toàn bộ dữ liệu.
   Mọi nguồn đều là file CỤC BỘ trong /data để APK chạy hoàn toàn offline.
   Không còn fetch tới CDN hay api.worldbank.org lúc chạy.
   ========================================================================== */

/* Đường dẫn tương đối để WebViewAssetLoader phục vụ được trong APK.
   Chỉ liệt kê những tệp thật sự tồn tại — không có "dự phòng" ở đây,
   vì một asset không tồn tại sẽ hỏng im lặng lúc chạy. */
const assetUrl = (relativePath) => new URL(relativePath, import.meta.url).href;
export const ASSETS = {
  // Resolve from this module, not the document URL, so project subpaths such
  // as GitHub Pages `/Earth3D/` cannot escape the deployed site root.
  topo50: assetUrl('../data/countries-50m.json'),
  meta:   assetUrl('../data/countries.json'),
  wb:     assetUrl('../data/wb-snapshot.json'),
};

/* Diện tích đất liền toàn thế giới (km²) — mốc để tính % số học. */
export const WORLD_LAND = 148_940_000;

/* 6 chỉ số giáo dục. Khớp với tools/fetch-wb-data.mjs */
export const WB_KEYS = ['pop', 'gdp', 'life', 'urban', 'growth', 'forest'];

const VI_REGION = {
  Africa: 'Châu Phi', Americas: 'Châu Mỹ', Asia: 'Châu Á', Europe: 'Châu Âu',
  Oceania: 'Châu Đại Dương', Antarctic: 'Nam Cực', Antarctica: 'Nam Cực',
  'Northern Africa':'Bắc Phi', 'Western Africa':'Tây Phi', 'Middle Africa':'Trung Phi',
  'Eastern Africa':'Đông Phi', 'Southern Africa':'Nam Phi',
  'Northern Europe': 'Bắc Âu', 'Western Europe': 'Tây Âu', 'Eastern Europe': 'Đông Âu',
  'Southern Europe': 'Nam Âu', 'Central Asia': 'Trung Á', 'Eastern Asia': 'Đông Á',
  'South-Eastern Asia': 'Đông Nam Á', 'Southern Asia': 'Nam Á', 'Western Asia': 'Tây Á',
  'Northern America': 'Bắc Mỹ', 'South America': 'Nam Mỹ', 'Central America': 'Trung Mỹ',
  Caribbean: 'Caribe', 'Australia and New Zealand': 'Úc & New Zealand',
  Melanesia: 'Melanesia', Micronesia: 'Micronesia', Polynesia: 'Polynesia',
};

/* Tên tiếng Việt thông dụng — Intl.DisplayNames không phủ hết các tên viết tắt. */
const VI_OVERRIDE = {
  US: 'Mỹ', GB: 'Anh', RU: 'Nga', KR: 'Hàn Quốc', KP: 'Triều Tiên', CZ: 'Séc', LA: 'Lào',
  SY: 'Syria', AE: 'UAE', CI: 'Bờ Biển Ngà', CD: 'CHDC Congo', CG: 'Cộng hòa Congo',
  FM: 'Micronesia', TL: 'Đông Timor', PS: 'Palestine', BN: 'Brunei', MM: 'Myanmar',
  CV: 'Cabo Verde', SZ: 'Eswatini', VA: 'Vatican',
};

const displayNames = (typeof Intl !== 'undefined' && Intl.DisplayNames)
  ? new Intl.DisplayNames(['vi'], { type: 'region' }) : null;

/** Đường dẫn cờ SVG (thư mục web/flags, tính từ index.html). */
export function flagSrc(iso2) {
  if (!iso2 || iso2.length !== 2) return '';
  return assetUrl(`../flags/${iso2.toLowerCase()}.svg`);
}

/** Thẻ <img> cờ SVG; trả về 🌍 nếu không có mã. */
export function flagHtml(iso2, cls = 'flag') {
  const s = flagSrc(iso2);
  return s ? `<img class="${cls}" src="${s}" alt="" loading="lazy" decoding="async">` : '🌍';
}

/** Cờ emoji từ mã ISO2; trả về 🌍 nếu mã không hợp lệ. */
export function flagEmoji(iso2) {
  if (!iso2 || iso2.length !== 2) return '🌍';
  return [...iso2.toUpperCase()]
    .map(c => String.fromCodePoint(127397 + c.charCodeAt(0))).join('');
}

/** Tên quốc gia tiếng Việt, ưu tiên bản tra cứu tay → Intl → tiếng Anh. */
export function viCountryName(m) {
  if (!m) return '—';
  const iso = (m.cca2 || '').toUpperCase();
  return VI_OVERRIDE[iso] || m.translations?.vie?.common
    || (displayNames && iso ? displayNames.of(iso) : '') || m.name?.common || '—';
}

/** Tên châu lục tiếng Việt. */
export function viRegionName(v) { return VI_REGION[v] || v || '—'; }

/** Châu lục đã gộp: Americas tách thành Bắc/Nam Mỹ. */
export function continentName(m) {
  if (!m) return '—';
  if (m.region === 'Americas') return m.subregion === 'South America' ? 'Nam Mỹ' : 'Bắc Mỹ';
  return viRegionName(m.region);
}

/** Chuẩn hoá 1 bản ghi raw của countries-in-the-world. */
function normalizeMeta(raw) {
  const curr = Array.isArray(raw.currency) ? raw.currency : Object.keys(raw.currencies || {});
  const cap = Array.isArray(raw.capital) ? raw.capital : (raw.capital ? [raw.capital] : []);
  const codes = (raw.callingCode || []).map(x => String(x).replace(/^\+/, ''));
  return {
    ...raw,
    capital: cap,
    flag: raw.flag || flagEmoji(raw.cca2),
    currencies: raw.currencies || Object.fromEntries(curr.map(c => [c, { name: c }])),
    demonyms: raw.demonyms || { eng: { m: raw.demonym || '', f: raw.demonym || '' } },
    idd: raw.idd || (codes.length ? { root: '+', suffixes: codes } : null),
  };
}

/** Bộ dữ liệu sau khi chuẩn hoá, dùng bởi toàn bộ phần còn lại. */
export const db = {
  features: [],
  topo50: null,
  topo10: null,
  metaByNum: new Map(),   // '036' -> meta
  metaBy3: new Map(),     // 'USA' -> meta
  areaRank: new Map(),    // 'USA' -> hạng diện tích
  wb: {},                // key -> Map('USA' -> {v, y})
  wbRank: {},            // key -> Map('USA' -> hạng)
  world: { pop: null, gdp: null },
};

// Ashmore shares Australia's ID. The polar cap is encoded as a ring
// at -89.999° with the Antarctic shoreline as its hole.
export function mapFeatures(topo) {
  const features = topojson.feature(topo, topo.objects.countries).features;
  const ids = new Map(), out = [];
  const polygons = f => f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates;
  for (const f of features) {
    if (f.properties.name === 'Kosovo') f.id = 'XK';
    if (f.id === '010') {
      for (const poly of polygons(f)) {
        if (poly.length > 1 && poly[0].every(p => p[1] < -89)) poly.shift();
      }
    }
    if (f.id && ids.has(f.id)) {
      const prev = ids.get(f.id);
      prev.geometry = {type:'MultiPolygon', coordinates:[...polygons(prev), ...polygons(f)]};
    } else {
      ids.set(f.id, f);
      out.push(f);
    }
  }
  return out;
}

export async function loadAll(onProgress = () => {}, prepareMap = topo => topo) {
  const get = async (url, label) => {
    onProgress(label);
    const res = await fetch(url, { cache: 'force-cache' });
    if (!res.ok) throw new Error(`${label}: HTTP ${res.status}`);
    return res.json();
  };

  const [topo, rawMeta, wb] = await Promise.all([
    get(ASSETS.topo50, 'Bản đồ'),
    get(ASSETS.meta, 'Dữ liệu quốc gia'),
    get(ASSETS.wb, 'Số liệu'),
  ]);

  db.topo50 = prepareMap(topo);
  db.features = mapFeatures(db.topo50);

  for (const raw of rawMeta) {
    const m = normalizeMeta(raw);
    if (m.cca3 === 'KOS') db.metaByNum.set('0XK', m);
    else if (m.ccn3) db.metaByNum.set(String(m.ccn3).padStart(3, '0'), m);
    if (m.cca3) db.metaBy3.set(m.cca3, m);
  }

  // Chỉ số World Bank đã chụp sẵn -> Map để truy vấn O(1)
  for (const key of WB_KEYS) {
    const rows = wb.indicators?.[key] || {};
    const map = new Map();
    for (const [iso, rec] of Object.entries(rows)) {
      if (db.metaBy3.has(iso)) map.set(iso, rec);
    }
    db.wb[key] = map;
  }
  db.world.pop = db.wb.pop.get('WLD')?.v ?? null;
  db.world.gdp = db.wb.gdp.get('WLD')?.v ?? null;

  // Bảng xếp hạng: diện tích lấy từ meta, các chỉ số còn lại lấy từ World Bank.
  const byArea = [...db.metaBy3.values()]
    .filter(m => m.area > 0).sort((a, b) => b.area - a.area);
  byArea.forEach((m, i) => db.areaRank.set(m.cca3, i + 1));

  for (const key of ['pop', 'gdp']) {
    const ranked = [...db.wb[key].entries()]
      .filter(([, x]) => Number.isFinite(x.v))
      .sort((a, b) => b[1].v - a[1].v);
    db.wbRank[key] = new Map(ranked.map(([iso], i) => [iso, i + 1]));
  }

  return db;
}
