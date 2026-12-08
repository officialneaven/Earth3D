/* ============================================================================
   ui.js — nối DOM với globe, tìm kiếm, tấm chi tiết và các công tắc.
   Giao diện ưu tiên ICON: mọi nút đều là icon, chữ chỉ xuất hiện khi cần
   (nhãn nước, số liệu, tab). Thiết kế COSMIC EXPLORATION cho OPPO Find N5 ngang.
   ========================================================================== */
import {
  db, loadAll, viCountryName, viRegionName, continentName, flagEmoji, WORLD_LAND,
} from './data.js';
import { createGlobe } from './globe.js';
import { createLabels } from './labels.js';
import { createQuiz } from './quiz.js';
import { LEGEND_VI, contStart, palette } from './palette.js';
import { llv } from './geo.js';
import { initCosmicBackground, showSelectionRing, staggerEntrance, hideAllPanels } from './effects.js';

const $ = (id) => document.getElementById(id);
const nf = new Intl.NumberFormat('vi-VN');
const nfc = new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 0 });

const fmtInt = (n) => Number.isFinite(n) ? nf.format(Math.round(n)) : '—';
const fmt1 = (n) => Number.isFinite(n) ? new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 1 }).format(n) : '—';

/** Rút gọn số lớn cho thẻ nhỏ: 1,4 tỷ / 331 nghìn / 88,9 triệu */
function human(n) {
  if (!Number.isFinite(n)) return '—';
  if (n >= 1e9) return (n / 1e9).toFixed(n >= 1e10 ? 1 : 2).replace(/\.0$/, '') + ' tỷ';
  if (n >= 1e6) return (n / 1e6).toFixed(n >= 1e7 ? 1 : 2).replace(/\.0$/, '') + ' triệu';
  if (n >= 1e3) return (n / 1e3).toFixed(1).replace(/\.0$/, '') + ' nghìn';
  return fmtInt(n);
}
const money = (n) => !Number.isFinite(n) ? '—'
  : n >= 1e12 ? '$' + (n / 1e12).toFixed(n >= 1e13 ? 1 : 2) + ' nghìn tỷ'
  : n >= 1e9 ? '$' + (n / 1e9).toFixed(n >= 1e10 ? 1 : 2) + ' tỷ'
  : n >= 1e6 ? '$' + (n / 1e6).toFixed(1) + ' triệu'
  : '$' + fmtInt(n);

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const set = (el, v) => { if (el) el.textContent = (v === undefined || v === null || v === '') ? '—' : v; };
const chips = (a) => !a?.length ? '<span class="chip">—</span>'
  : a.map(x => `<span class="chip">${esc(x)}</span>`).join('');

/* ---------------------------------------------------------------------------
   Trạng thái giao diện được nhớ lại (không gian, lớp hiển thị) để mở lại
   vẫn giữ đúng cảm giác mà trẻ đã chọn.
   ------------------------------------------------------------------------- */
const PREF = 'earth3d:prefs:v2';
const prefs = (() => {
  try { return JSON.parse(localStorage.getItem(PREF) || '{}'); } catch { return {}; }
})();
const savePrefs = () => { try { localStorage.setItem(PREF, JSON.stringify(prefs)); } catch { } };

export async function boot() {
  const loading = $('loading');
  const setLoading = (t) => { if (t) loading.querySelector('b').textContent = t; };

  setLoading('Đang tải dữ liệu…');
  try {
    await loadAll((label) => setLoading(`Đang tải ${label.toLowerCase()}…`));
  } catch (e) {
    console.error(e);
    loading.hidden = true;
    showError('Không đọc được dữ liệu bản đồ trong máy. Hãy thử cài lại ứng dụng.');
    return;
  }

  /* ---------- Khởi tạo cosmic background ---------- */
  const cosmic = initCosmicBackground();

  /* ---------- globe + nhãn ---------- */
  const globe = createGlobe({
    stage: $('stage'),
    onSelect: (m, f) => {
      renderCard(m);
      renderSheet(m);
      labels.clear();
      // Selection ripple effect at click position
      // f is the feature; we need screen coords. Use globe.project with anchor.
      if (m?.latlng?.length) {
        const proj = globe.project(m.latlng[0], m.latlng[1], globe.labelRadius(true));
        if (proj) showSelectionRing(proj.x, proj.y);
      }
    },
  });
  const labels = createLabels({ host: $('labels'), globe });

  const quiz = createQuiz({
    host: $('quiz'),
    globe,
    onFly: (iso) => globe.goToIso(iso),
  });

  setLoading('Đang dựng bản đồ…');
  await new Promise(r => setTimeout(r, 30));
  await globe.buildLand((p) => setLoading(`Đang dựng bản đồ… ${Math.round(p * 100)}%`));

  buildLegend();
  loading.hidden = true;

  // Staggered entrance for panels
  staggerEntrance(['card', 'layers', 'legend', 'sheet']);

  // Nhãn được vẽ lại mỗi khung hình; chỉ chạy khi thật sự có thay đổi.
  let lastDirty = true;
  globe.onFrame = () => {
    if (globe.state.dirty || lastDirty) { labels.update(); lastDirty = false; }
  };

/* ---------- chú giải màu châu lục ---------- */
  function buildLegend() {
    $('lgList').innerHTML = Object.keys(LEGEND_VI).map(reg => {
      const base = contStart.get(reg);
      if (base == null) return '';
      const n = db.features.filter(f => {
        const m = globe.metaFor(f);
        return m?.region === reg || (reg === 'Antarctic' && m?.name?.common === 'Antarctica');
      }).length;
      if (!n) return '';
      return `<div><i style="background:${palette[base]}"></i>${LEGEND_VI[reg]}</div>`;
    }).join('');
  }

  /* ---------- thẻ quốc gia (góc trái, icon + số liệu gọn) ---------- */
  function renderCard(m) {
    const card = $('card');
    if (!m) {
      card.classList.remove('show');
      document.body.classList.remove('sheetOpen');
      $('sheet').classList.remove('open');
      return;
    }
    $('cFlag').textContent = m.flag || flagEmoji(m.cca2);
    $('cName').textContent = viCountryName(m);
    $('cSub').textContent = [continentName(m), viRegionName(m.subregion)].filter(Boolean).join(' · ');

    const pop = db.wb.pop.get(m.cca3);
    set($('cArea'), fmtInt(m.area) + ' km²');
    set($('cPop'), pop ? human(pop.v) : '—');
    set($('cCap'), (m.capital || [])[0] || '—');

    card.classList.add('show');
  }

  /* ---------- tấm chi tiết (trượt từ phải) ---------- */
  function renderSheet(m) {
    const sheet = $('sheet');
    if (!m) { sheet.classList.remove('open'); document.body.classList.remove('sheetOpen'); return; }

    $('sFlag').textContent = m.flag || flagEmoji(m.cca2);
    $('sName').textContent = viCountryName(m);
    $('sOff').textContent = m.translations?.vie?.official || m.name?.official || m.name?.common || '—';

    // Tổng quan
    const pop = db.wb.pop.get(m.cca3);
    const gdp = db.wb.gdp.get(m.cca3);
    const ar = db.areaRank.get(m.cca3);
    set($('area'), fmtInt(m.area) + ' km²');
    set($('arank'), ar ? `#${ar} TG` : '—');
    set($('pop'), pop ? fmtInt(pop.v) : '—');
    set($('prank'), db.wbRank.pop?.get(m.cca3) ? `#${db.wbRank.pop.get(m.cca3)}` : '—');
    set($('gdp'), gdp ? money(gdp.v) : '—');
    set($('grank'), db.wbRank.gdp?.get(m.cca3) ? `#${db.wbRank.gdp.get(m.cca3)}` : '—');
    const pc = gdp && pop ? gdp.v / pop.v : null;
    set($('gdppc'), pc ? money(pc) : '—');
    set($('gyear'), gdp ? String(gdp.y) : '—');

    $('vCapital').innerHTML = (m.capital || []).join(', ') || '<span class="chip">—</span>';
    set($('vContinent'), continentName(m));
    set($('vRegion'), [viRegionName(m.region), viRegionName(m.subregion)].filter(Boolean).join(' · '));
    set($('vIso'), [m.cca2, m.cca3, m.ccn3].filter(Boolean).join(' · '));
    $('vCurrency').innerHTML = chips(Object.keys(m.currencies || {}));
    $('vLang').innerHTML = chips(Object.values(m.languages || {}));

    // Địa lý
    const nb = (m.borders || []).length;
    set($('vDensity'), fmtInt(m.area / (pop?.v || 1)));
    set($('vNeighbors'), nb);
    set($('vIsland'), m.landlocked ? 'Nội lục' : nb === 0 ? 'Không giáp nước' : 'Có giáp nước');
    set($('vCross'), crossEquator(m) ? 'Có' : 'Không');
    set($('vEqDist'), m.latlng?.length ? fmtInt(Math.abs(m.latlng[0]) * 111.32) + ' km' : '—');
    set($('vHemi'), hemiName(m));
    set($('vCoords'), m.latlng?.length
      ? Number(m.latlng[0]).toFixed(2) + '°, ' + Number(m.latlng[1]).toFixed(2) + '°' : '—');
    $('vBorders').innerHTML = chips((m.borders || []).map(c => {
      const x = db.metaBy3.get(c); return x ? viCountryName(x) : c;
    }));
    $('vTld').innerHTML = chips(m.tld || []);
    $('vCalling').innerHTML = chips((m.idd?.suffixes || []).slice(0, 5).map(s => (m.idd?.root || '+') + s));

    // Kinh tế
    set($('vGgr'), db.wbRank.gdp?.get(m.cca3) ? `#${db.wbRank.gdp.get(m.cca3)}` : '—');
    set($('vGshare'), gdp && db.world.gdp ? (gdp.v / db.world.gdp * 100).toFixed(1) + '% GDP TG' : '—');
    set($('vPgr'), db.wbRank.pop?.get(m.cca3) ? `#${db.wbRank.pop.get(m.cca3)}` : '—');
    set($('vPshare'), pop && db.world.pop ? (pop.v / db.world.pop * 100).toFixed(1) + '% dân TG' : '—');
    set($('vAgr'), ar ? `#${ar}` : '—');
    set($('vAshare'), (m.area / WORLD_LAND * 100).toFixed(2) + '% đất liền');
    set($('vGrowth'), fmt1(db.wb.growth.get(m.cca3)?.v) + '%');

    // Xã hội
    set($('vLife'), fmt1(db.wb.life.get(m.cca3)?.v) + ' năm');
    set($('vUrban'), fmt1(db.wb.urban.get(m.cca3)?.v) + '%');
    set($('vForest'), fmt1(db.wb.forest.get(m.cca3)?.v) + '%');
    set($('vDemonym'), m.demonyms?.vie?.m || m.demonyms?.eng?.m || m.demonym || '—');

    sheet.classList.add('open');
    document.body.classList.add('sheetOpen');
  }

  /** Các nước bị xích đạo cắt ngang (danh sách tĩnh vì hình học đã ổn định). */
  const EQ_CROSS = new Set(['ID', 'BR', 'EC', 'CO', 'GQ', 'KI', 'SO', 'PG',
    'MZ', 'UG', 'GA', 'CD', 'PE', 'VE', 'CR', 'AU', 'MN']);
  const crossEquator = (m) => EQ_CROSS.has(m.cca3);

  function hemiName(m) {
    if (!m?.latlng?.length) return '—';
    const [a, b] = m.latlng;
    return (a >= 0 ? 'Bắc' : 'Nam') + ' · ' + (b >= 0 ? 'Đông' : 'Tây');
  }

/* ---------- tìm kiếm ---------- */
  const searchInput = $('search');
  const results = $('results');
  let resIdx = -1;

  /** Bỏ dấu để tìm "viet nam" cũng ra "Việt Nam". */
  const fold = (s) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');

  function search(q) {
    q = q.trim();
    if (!q) { closeResults(); return; }
    const fq = fold(q);
    const rows = [];
    for (const m of db.metaBy3.values()) {
      const vi = viCountryName(m);
      const fvi = fold(vi);
      if (fvi.includes(fq) || fold(m.name?.common || '').includes(fq)
        || fold(m.cca2 || '').includes(fq) || fold(m.cca3 || '').includes(fq)) {
        rows.push(m);
      }
      if (rows.length >= 12) break;
    }
    rows.sort((a, b) => b.area - a.area);

    if (!rows.length) {
      results.innerHTML = '<div class="resEmpty">Không tìm thấy quốc gia này</div>';
    } else {
      results.innerHTML = '<ul>' + rows.map(m =>
        `<li><button class="res" data-iso="${m.cca3}">
           <span class="fl">${m.flag || flagEmoji(m.cca2)}</span>
           <span class="nm">${markHit(viCountryName(m), q)}</span>
           <span class="sub">${esc(continentName(m))}</span>
         </button></li>`).join('') + '</ul>';
    }
    resIdx = -1;
    results.classList.add('show');
    searchInput.setAttribute('aria-expanded', 'true');
    results.querySelectorAll('.res').forEach(b => {
      b.onclick = () => {
        searchInput.value = '';
        closeResults();
        globe.goToIso(b.dataset.iso);
        searchInput.blur();
      };
    });
  }

  function closeResults() {
    results.classList.remove('show');
    results.innerHTML = '';
    searchInput.setAttribute('aria-expanded', 'false');
    resIdx = -1;
  }

  function moveResult(step) {
    const bs = [...results.querySelectorAll('.res')];
    if (!bs.length) return;
    resIdx = (resIdx + step + bs.length) % bs.length;
    bs.forEach((b, i) => b.classList.toggle('kb', i === resIdx));
    bs[resIdx].scrollIntoView({ block: 'nearest' });
  }

  function markHit(text, q) {
    const t = String(text ?? '');
    const i = fold(t).indexOf(fold(q));
    if (i < 0) return esc(t);
    return esc(t.slice(0, i)) + '<mark>' + esc(t.slice(i, i + q.length)) + '</mark>'
      + esc(t.slice(i + q.length));
  }

  searchInput.addEventListener('input', () => {
    $('clear').classList.toggle('show', !!searchInput.value);
    search(searchInput.value);
  });
  searchInput.addEventListener('focus', () => { if (searchInput.value) search(searchInput.value); });
  searchInput.addEventListener('blur', () => setTimeout(closeResults, 150));
  searchInput.addEventListener('keydown', (e) => {
    const open = results.classList.contains('show');
    if (e.key === 'ArrowDown') { e.preventDefault(); moveResult(open ? 1 : 0); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); moveResult(-1); }
    else if (e.key === 'Enter') {
      if (open && resIdx >= 0) { e.preventDefault(); results.querySelectorAll('.res')[resIdx]?.click(); }
    } else if (e.key === 'Escape') { closeResults(); searchInput.blur(); }
  });
  $('clear').onclick = () => {
    searchInput.value = '';
    $('clear').classList.remove('show');
    closeResults();
    searchInput.focus();
  };

  /* ---------- nút công cụ ---------- */
  const togglePanel = (panel, btn) => {
    const on = panel.classList.contains('show');
    hideAllPanels();
    if (!on) { panel.classList.add('show'); btn.classList.add('on'); }
  };
  $('btnLayers').onclick = () => togglePanel($('layers'), $('btnLayers'));
  $('btnLegend').onclick = () => togglePanel($('legend'), $('btnLegend'));

  $('btnRandom').onclick = () => randomCountry();
  $('btnReset').onclick = () => {
    globe.resetView();
    renderCard(null);
    renderSheet(null);
    labels.clear();
  };
  $('btnQuiz').onclick = () => { hideAllPanels(); quiz.toggle(); };
  $('btnDetail').onclick = () => {
    const m = globe.iso ? db.metaBy3.get(globe.iso) : null;
    if (m) renderSheet(m);
  };
  $('btnSpeak').onclick = () => {
    const m = globe.iso ? db.metaBy3.get(globe.iso) : null;
    if (m) speak(viCountryName(m));
  };
  $('closeSheet').onclick = () => { $('sheet').classList.remove('open'); document.body.classList.remove('sheetOpen'); };

  // Chạm ra ngoài thì đóng mọi bảng bật lên.
  document.addEventListener('pointerdown', (e) => {
    if (!e.target.closest('.layers,.legend,#btnLayers,#btnLegend')) hideAllPanels();
  });

  function randomCountry() {
    // Ưu tiên nước đủ thông tin và đủ lớn để trẻ dễ nhìn thấy trên cầu.
    const pool = [...db.metaBy3.values()].filter(m => m.area > 15000 && m.capital?.length);
    if (!pool.length) return;
    globe.goToIso(pool[Math.floor(Math.random() * pool.length)].cca3);
  }

  /** Đọc tên bằng tiếng Việt. Bọc try vì một số thiết bị không có TTS. */
  /** Đọc tên bằng tiếng Việt. Tối đa volume, ưu tiên giọng có âm lượng cao. */
  function speak(text) {
    try {
      if (!('speechSynthesis' in window) || !text) return;
      window.speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(text);
      u.lang = 'vi-VN'; u.rate = .95; u.pitch = 1; u.volume = 1; // âm lượng tối đa
      // Ưu tiên giọng tiếng Việt có sẵn trên thiết bị (Android/iOS).
      const voices = window.speechSynthesis.getVoices().filter(v => v.lang.startsWith('vi'));
      if (voices.length) u.voice = voices[0];
      else {
        const anyVi = window.speechSynthesis.getVoices().find(v => /vi-?VN/i.test(v.lang));
        if (anyVi) u.voice = anyVi;
      }
      window.speechSynthesis.speak(u);
    } catch (e) { console.warn('speech', e); }
  }

/* ---------- công tắc lớp hiển thị ---------- */
  const LAYERS = [
    ['swWater', 'water', false],
    ['swRelief', 'relief', true],
    ['swAtmo', 'atmo', false],
    ['swGeo', 'geo', false],
    ['swGrid', 'grid', true],
    ['swLabels', 'labels', true],
    ['swFocus', 'focus', false],
    ['swSpin', 'spin', true],
  ];

  for (const [id, key, rebuilds] of LAYERS) {
    const input = $(id);
    if (!input) continue;
    // Khôi phục lựa chọn đã lưu (mặc định lấy theo trạng thái hiện tại của globe).
    input.checked = prefs[key] === undefined ? globe.state[key] : !!prefs[key];
    input.addEventListener('change', async () => {
      prefs[key] = input.checked;
      savePrefs();
      const needRebuild = globe.setLayer(key, input.checked);
      if (needRebuild && rebuilds) {
        $('loading').hidden = false;
        $('loading').querySelector('b').textContent = 'Đang dựng lại bản đồ…';
        await globe.buildLand();
        $('loading').hidden = true;
        labels.clear();
      }
      // Nhãn không phải công tắc của globe mà là của lớp UI -> tự vẽ lại.
      if (key === 'labels' || key === 'focus') labels.clear();
    });
    // Đồng bộ trạng thái ban đầu (không ghi prefs).
    globe.setLayer(key, input.checked);
  }

  /* ---------- chế độ không gian ---------- */
  const btnSpace = $('btnSpace');
  function applySpace(on) {
    document.body.classList.toggle('space', on);
    btnSpace.classList.toggle('on', on);
    btnSpace.setAttribute('aria-pressed', on ? 'true' : 'false');
    globe.setSpace(on);
    prefs.space = on;
    savePrefs();
  }
  applySpace(!!prefs.space);
  btnSpace.onclick = () => applySpace(!document.body.classList.contains('space'));

  /* ---------- tab trong tấm chi tiết ---------- */
  document.querySelectorAll('.tab').forEach(b => {
    b.onclick = () => {
      document.querySelectorAll('.tab').forEach(x => x.classList.remove('active'));
      document.querySelectorAll('.panel').forEach(x => x.classList.remove('active'));
      b.classList.add('active');
      $('p-' + b.dataset.t)?.classList.add('active');
    };
  });

  /* ---------- phím tắt ---------- */
  addEventListener('keydown', (e) => {
    if (e.target.tagName === 'INPUT' || quiz.isOpen) return;
    const k = e.key.toLowerCase();
    if (k === '/') { e.preventDefault(); searchInput.focus(); }
    else if (k === 'r') randomCountry();
    else if (k === 'h') globe.resetView(), renderCard(null), renderSheet(null);
    else if (k === 'l') $('btnLegend').click();
    else if (k === 'y') $('btnLayers').click();
    else if (k === 'q') quiz.toggle();
    else if (k === 'escape') { hideAllPanels(); closeResults(); }
  });

  /* ---------- nút về góc nhìn đầu (Android) ---------- */
  window.__earthBack = () => {
    if (quiz.isOpen) { quiz.hide(); return true; }
    if ($('sheet').classList.contains('open')) { renderSheet(null); return true; }
    if ($('card').classList.contains('show')) { renderCard(null); return true; }
    return false;
  };

  console.info('Earth3D sẵn sàng:', db.features.length, 'lãnh thổ,',
    db.metaBy3.size, 'quốc gia');
}

/* ============================================================================
   Điểm khởi chạy. Bọc try để lỗi WebGL (thiếu driver, thiếu bộ nhớ) hiện ra
   cho người dùng thay vì để màn hình đứng vô tận ở "Đang tải…".
   ========================================================================== */
boot().catch((e) => {
  console.error('Earth3D khởi động lỗi:', e, e?.stack);
  showError(e?.message || 'Lỗi không xác định khi khởi động.');
});

/** Hiện hộp thoại lỗi thay vì để màn hình đứng vô tận ở "Đang tải…". */
function showError(msg) {
  const l = document.getElementById('loading');
  if (l) l.hidden = true;
  const box = document.getElementById('error');
  const m = document.getElementById('errorMsg');
  if (m) m.textContent = msg;
  if (box) { box.hidden = false; box.classList.add('show'); }
}
