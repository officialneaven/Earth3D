/* ============================================================================
   ui.js — nối DOM với quả địa cầu, danh sách quốc gia, âm thanh và công tắc.
   Giao diện ưu tiên ICON: mọi nút đều là icon, chữ chỉ xuất hiện khi cần
   (nhãn nước, số liệu). Thiết kế COSMIC EXPLORATION cho OPPO Find N5 ngang.
   ========================================================================== */
import {
  db, loadAll, viCountryName, viRegionName, continentName, flagHtml,
} from './data.js';
import { createGlobe, prepareMap } from './globe.js';
import { createLabels } from './labels.js';
import { createQuiz, GAME_MODES } from './quiz.js';
import { LEGEND_VI, terrainStart, palette } from './palette.js';
import { habitats } from './wildlife.js';
import { staggerEntrance, hideAllPanels } from './effects.js';

const $ = (id) => document.getElementById(id);
const SPEAKER_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9h4l5-4v14l-5-4H4V9zm12.5 3a4 4 0 00-2-3.5v7a4 4 0 002-3.5zm-2 8.3a7 7 0 000-14.6v2.1a5 5 0 010 10.5v2z"/></svg>';
const nf = new Intl.NumberFormat('vi-VN');
const nfc = new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 0 });

const fmtInt = (n) => Number.isFinite(n) ? nf.format(Math.round(n)) : '—';

/** Rút gọn số lớn cho thẻ nhỏ: 1,4 tỷ / 331 nghìn / 88,9 triệu */
function human(n) {
  if (!Number.isFinite(n)) return '—';
  if (n >= 1e9) return (n / 1e9).toFixed(n >= 1e10 ? 1 : 2).replace(/\.0$/, '') + ' tỷ';
  if (n >= 1e6) return (n / 1e6).toFixed(n >= 1e7 ? 1 : 2).replace(/\.0$/, '') + ' triệu';
  if (n >= 1e3) return (n / 1e3).toFixed(1).replace(/\.0$/, '') + ' nghìn';
  return fmtInt(n);
}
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
const GAME_PROGRESS_KEY = 'earth3d:games:v1';
const readGameProgress = () => {
  try {
    const saved = JSON.parse(localStorage.getItem(GAME_PROGRESS_KEY) || '{}');
    return {
      age: saved.age === 'older' ? 'older' : 'easy',
      stars: Number.isSafeInteger(saved.stars) && saved.stars >= 0 ? saved.stars : 0,
      rounds: Number.isSafeInteger(saved.rounds) && saved.rounds >= 0 ? saved.rounds : 0,
      learned: saved.learned && typeof saved.learned === 'object' && !Array.isArray(saved.learned)
        ? Object.fromEntries(Object.entries(saved.learned).filter(([iso, value]) =>
          /^[A-Z]{3}$/.test(iso) && Number.isSafeInteger(value) && value >= 0).map(([iso, value]) => [iso, Math.min(value, 99)]))
        : {},
    };
  } catch { return { age: 'easy', stars: 0, rounds: 0, learned: {} }; }
};
let gameProgress = readGameProgress();
const saveGameProgress = () => {
  try { localStorage.setItem(GAME_PROGRESS_KEY, JSON.stringify(gameProgress)); } catch { /* Session remains playable without storage. */ }
};

export async function boot() {
  const loading = $('loading');
  const setLoading = (t) => { if (t) loading.querySelector('b').textContent = t; };

  setLoading('Đang tải dữ liệu…');
  try {
    await loadAll((label) => setLoading(`Đang tải ${label.toLowerCase()}…`),prepareMap);
  } catch (e) {
    console.error(e);
    loading.hidden = true;
    showError('Không đọc được dữ liệu bản đồ trong máy. Hãy thử cài lại ứng dụng.');
    return;
  }

  // Optional generated Vietnamese recordings. Missing names fall back to the
  // device speech engine until their individual offline files are added.
  let countryAudioFiles = {};
  try {
    const audioResponse = await fetch(
      new URL('../audio/countries/index.json', import.meta.url), { cache: 'force-cache' });
    if (audioResponse.ok) countryAudioFiles = (await audioResponse.json()).files || {};
  } catch { /* Keep voice features working with the local TTS fallback. */ }




  /* ---------- globe + nhãn ---------- */
  let quiz = null;
  const globe = createGlobe({
    stage: $('stage'),
    onSelect: (m, f) => {
      if (quiz?.isOpen) {
        if (quiz.isTouchMode && m) {
          const accepted = quiz.answerCountry(m.cca3);
          if (!accepted) {
            const target = db.metaBy3.get(quiz.targetIso);
            globe.clearSelection(false);
            if (target) globe.flyContinent(target);
          }
        }
        renderCard(null);
        labels.clear();
        syncCountryHighlight();
        return;
      }
      // One selected country is shown in the compact card; selecting it again clears it.
      renderCard(m);
      if (m) addStamp(m);
      labels.clear();
      syncCountryHighlight();

    },
  });
  // Full overlays do not need a continuously rendered globe behind them.
  const overlays = ['gameMenu','passport','voiceHelp','quiz'].map($);
  const updateCover = () => {
    globe.state.covered = overlays.some(el => el.id==='quiz'
      ? el.classList.contains('show') && !['map','touch'].includes(el.dataset.mode)
      : !el.hidden);
    globe.state.dirty=true;
  };
  const coverObserver=new MutationObserver(updateCover);
  for(const el of overlays) coverObserver.observe(el,{attributeFilter:['hidden','class','data-mode']});

  const labels = createLabels({ host: $('labels'), globe });

  quiz = createQuiz({
    host: $('quiz'),
    globe,
    onFly: (iso) => globe.goToIso(iso),
    onFlyContinent: (m) => globe.flyContinent(m),
    onClearSelection: () => globe.clearSelection(false),
    onCorrect: (m) => {
      addStamp(m);
      gameProgress.stars++;
      gameProgress.learned[m.cca3] = Math.min(99, (gameProgress.learned[m.cca3] || 0) + 1);
      saveGameProgress();
    },
    onRoundComplete: () => {
      gameProgress.rounds++;
      saveGameProgress();
    },
    onSpeak: (text, lang) => speakGreeting(text, lang),
  });

  /* ---------- danh sách quốc gia + du lịch ---------- */
  const continentOrder = ['Asia', 'Europe', 'Africa', 'North America', 'South America', 'Oceania', 'Antarctic', 'Antarctica'];
  const continentTitles = {
    Asia: 'Châu Á', Europe: 'Châu Âu', Africa: 'Châu Phi',
    'North America': 'Bắc Mỹ', 'South America': 'Nam Mỹ',
    Oceania: 'Châu Đại Dương', Antarctic: 'Nam Cực', Antarctica: 'Nam Cực',
  };
  const asiaOrder = ['South-Eastern Asia', 'Eastern Asia', 'Southern Asia', 'Central Asia', 'Western Asia'];
  const continentKey = (m) => {
    if (!m) return null;
    if (m.region === 'Americas') return m.subregion === 'South America' ? 'South America' : 'North America';
    return m.region || null;
  };
  let featureByIso = new Map();
  let countryOrder = [];
  const countryRows = new Map();

  const btnCountries = $('btnCountries');
  const countryShade = $('countryShade');
  const countryDrawer = $('countryDrawer');
  const countryClose = $('countryClose');
  const countryFilter = $('countryFilter');
  const countryList = $('countryList');
  const countryCount = $('countryCount');
  const tourToggle = $('tourToggle');
  const tourIcon = $('tourIcon');
  const tourText = $('tourText');
  const tourCountdown = $('tourCountdown');
  const tourProgress = $('tourProgress');
  const btnFlights = $('btnFlights');
  const flightPanel = $('flightPanel');
  const flightFrom = $('flightFrom');
  const flightTo = $('flightTo');
  const flightStart = $('flightStart');
  const flightStop = $('flightStop');
  const flightHud = $('flightHud');
  const flightHudRoute = $('flightHudRoute');
  const flightHudTimer = $('flightHudTimer');
  const flightHudProgress = $('flightHudProgress');
  const flightHudFill = $('flightHudFill');
  const flightStopHud = $('flightStopHud');
  let flightHudActive = false;
  let flightHudLastSecond = -1;
  const gameMenu = $('gameMenu');
  const gameMenuClose = $('gameMenuClose');
  const gameModes = $('gameModes');
  const gameAgeButtons = [...document.querySelectorAll('[data-game-age]')];

  const foldText = (s) => String(s ?? '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');

  function buildCountryIndex() {
    featureByIso = new Map();
    for (const f of db.features) {
      const m = globe.metaFor(f);
      if (m) featureByIso.set(m.cca3, f);
    }
    countryOrder = [...db.metaBy3.values()]
      .filter(m => m.cca3 && (m.latlng?.length || featureByIso.has(m.cca3)))
      .sort((a, b) => {
        const rank = (x) => { const i = continentOrder.indexOf(continentKey(x)); return i < 0 ? 99 : i; };
        let d = rank(a) - rank(b);
        if (d) return d;
        if (a.region === 'Asia' && b.region === 'Asia') {
          const sub = (x) => { const i = asiaOrder.indexOf(x.subregion); return i < 0 ? 99 : i; };
          d = sub(a) - sub(b);
          if (d) return d;
        }
        return viCountryName(a).localeCompare(viCountryName(b), 'vi');
      });
    for (const select of [flightFrom, flightTo]) {
      if (!select) continue;
      select.replaceChildren();
      const placeholder = document.createElement('option');
      placeholder.value = '';
      placeholder.textContent = 'Chọn quốc gia';
      placeholder.disabled = true;
      placeholder.selected = true;
      select.append(placeholder);
      for (const m of countryOrder) {
        if (!featureByIso.has(m.cca3)) continue;
        const option = document.createElement('option');
        option.value = m.cca3;
        option.textContent = viCountryName(m);
        select.append(option);
      }
    }
    const flightCountryCount = countryOrder.filter(m => featureByIso.has(m.cca3)).length;
    if (tourToggle) tourToggle.disabled = !countryOrder.length;
    if (btnFlights) btnFlights.disabled = flightCountryCount < 2;
  }

  function syncCountryHighlight() {
    for (const [iso, row] of countryRows) {
      const active = iso === globe.iso;
      row.classList.toggle('active', active);
      if (active) row.setAttribute('aria-current', 'true');
      else row.removeAttribute('aria-current');
    }
  }

  function renderCountryList() {
    const q = foldText(countryFilter?.value || '');
    const rows = countryOrder.filter((m) => {
      if (!q) return true;
      return foldText(viCountryName(m)).includes(q)
        || foldText(m.name?.common).includes(q)
        || foldText(m.cca2).includes(q)
        || foldText(m.cca3).includes(q)
        || foldText(continentName(m)).includes(q);
    });
    countryRows.clear();
    if (countryCount) countryCount.textContent = (q ? rows.length + ' / ' : '') + countryOrder.length + ' quốc gia và vùng lãnh thổ';
    const frag = document.createDocumentFragment();
    let lastCont = null, lastSub = null, group = null;
    const counts = new Map();
    for (const m of rows) { const k = continentKey(m) || 'Other'; counts.set(k, (counts.get(k) || 0) + 1); }
    for (const m of rows) {
      const k = continentKey(m) || 'Other';
      if (k !== lastCont) {
        lastCont = k; lastSub = null;
        group = document.createElement('section');
        group.className = 'continentGroup';
        const h = document.createElement('div');
        h.className = 'continentTitle';
        h.innerHTML = '<span>' + esc(continentTitles[k] || viRegionName(k)) + '</span><span>' + (counts.get(k) || 0) + '</span>';
        group.appendChild(h);
        frag.appendChild(group);
      }
      if (k === 'Asia' && lastSub !== m.subregion) {
        lastSub = m.subregion;
        const sub = document.createElement('div');
        sub.className = 'subregionTitle';
        sub.textContent = viRegionName(m.subregion);
        group.appendChild(sub);
      }
      const row = document.createElement('button');
      row.type = 'button';
      row.className = 'countryRow';
      row.dataset.iso = m.cca3;
      row.innerHTML = '<span class="cflag">' + flagHtml(m.cca2) + '</span>'
        + '<span class="cname">' + esc(viCountryName(m)) + '</span>'
        + '<span class="ccode">' + esc(m.cca2 || m.cca3) + '</span>'
        + '<span class="ccheck" aria-hidden="true">✓</span>';
      const item = document.createElement('div');
      item.className = 'countryItem';
      const audioButton = document.createElement('button');
      audioButton.type = 'button';
      audioButton.className = 'countryAudio';
      audioButton.dataset.iso = m.cca3;
      audioButton.setAttribute('aria-label', `Nghe tên ${viCountryName(m)}`);
      audioButton.innerHTML = SPEAKER_ICON;
      item.append(row, audioButton);
      group.appendChild(item);
      countryRows.set(m.cca3, row);
    }
    if (!rows.length) {
      const p = document.createElement('div');
      p.className = 'emptyCountries';
      p.textContent = countryOrder.length ? 'Không tìm thấy quốc gia phù hợp.' : 'Đang tải danh sách…';
      frag.appendChild(p);
    }
    countryList.replaceChildren(frag);
    syncCountryHighlight();
  }

  function openCountryDrawer(open) {
    countryDrawer.classList.toggle('open', open);
    countryShade.classList.toggle('open', open);
    btnCountries.classList.toggle('on', open);
    btnCountries.setAttribute('aria-expanded', String(open));
    countryDrawer.setAttribute('aria-hidden', String(!open));
    if (open) {
      countryDrawer.removeAttribute('inert');
      countryFilter.value = '';
      if (!countryRows.size || countryRows.size!==countryOrder.length) renderCountryList();
      syncCountryHighlight();
      requestAnimationFrame(() => {
        const r = countryRows.get(globe.iso);
        if (r) r.scrollIntoView({ block: 'center' });
        countryClose.focus({ preventScroll: true });
      });
    } else {
      countryDrawer.setAttribute('inert', '');
      if (countryDrawer.contains(document.activeElement)) btnCountries.focus({ preventScroll: true });
    }
  }

  /* ---------- du lịch 10 giây ---------- */
  const TOUR_MS = 10000;
  let touring = false, tourTimer = null, tourDeadline = 0;
  function kidPool() {
    const big = countryOrder.filter((m) => m.area > 15000).map((m) => m.cca3);
    return big.length ? big : countryOrder.map((m) => m.cca3);
  }
  function updateTourUI(now = performance.now()) {
    const remain = Math.max(0, tourDeadline - now);
    tourProgress.style.transform = 'scaleX(' + (touring ? 1 - Math.min(1, remain / TOUR_MS) : 0) + ')';
    const countdown=touring ? Math.ceil(remain / 1000) + 's' : '';
    if(tourCountdown.textContent===countdown && tourToggle.classList.contains('active')===touring) return;
    tourToggle.classList.toggle('active', touring);
    tourToggle.setAttribute('aria-pressed', String(touring));
    tourIcon.textContent = touring ? '⏸' : '▶';
    tourText.textContent = touring ? 'Dừng du lịch' : 'Du lịch · 10s';
    tourCountdown.textContent = countdown;
  }
  function stopTour() {
    touring = false;
    clearTimeout(tourTimer); tourTimer = null; tourDeadline = 0;
    updateTourUI();
  }
  function scheduleTour() {
    clearTimeout(tourTimer);
    if (!touring) return;
    tourDeadline = performance.now() + TOUR_MS;
    tourTimer = setTimeout(nextTour, TOUR_MS);
    updateTourUI();
  }
  function nextTour() {
    if (!touring || !countryOrder.length) return;
    const pool = kidPool();
    if (!pool.length) { stopTour(); return; }
    const i = pool.indexOf(globe.iso);
    const next = pool[(i + 1) % pool.length];
    globe.goToIso(next);
    scheduleTour();
  }
  function startTour() {
    if (!countryOrder.length) return;
    touring = true;
    if (globe.flightProgress!==null) stopCountryFlight();
    if (globe.state) globe.state.spin = false;
    const spinInput = $('swSpin');
    if (spinInput) spinInput.checked = false;
    prefs.spin = false; savePrefs();
    openCountryDrawer(false);
    if (globe.iso) scheduleTour(); else nextTour();
  }
  tourToggle.onclick = () => (touring ? stopTour() : startTour());

  function renderGameMenu() {
    for (const button of gameAgeButtons) {
      const selected = button.dataset.gameAge === gameProgress.age;
      button.classList.toggle('active', selected);
      button.setAttribute('aria-pressed', String(selected));
    }
    gameModes.replaceChildren();
    for (const game of GAME_MODES) {
      if (game.minAge === 'older' && gameProgress.age !== 'older') continue;
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'gameMode';
      button.dataset.game = game.id;
      button.disabled = !quiz.canStart(game.id, gameProgress.age);
      const icon = document.createElement('span');
      icon.className = 'gameModeIcon';
      icon.textContent = game.icon;
      const copy = document.createElement('span');
      const title = document.createElement('strong');
      title.textContent = game.title;
      const description = document.createElement('small');
      description.textContent = game.description;
      copy.append(title, description);
      button.append(icon, copy);
      button.addEventListener('click', () => {
        if (game.id === 'explore') {
          closeGameMenu();
          globe.clearSelection(false);
          globe.resetView();
          return;
        }
        closeGameMenu();
        globe.stopFlight();
        globe.clearSelection(false);
        globe.resetView();
        globe.state.spin = false;
        const spinInput = $('swSpin');
        if (spinInput) spinInput.checked = false;
        prefs.spin = false;
        savePrefs();
        if (!quiz.start(game.id, gameProgress.age)) openGameMenu();
      });
      gameModes.append(button);
    }
  }

  function openGameMenu() {
    if (quiz.isOpen) quiz.hide();
    stopTour();
    hideAllPanels();
    openCountryDrawer(false);
    flightPanel.hidden = true;
    btnFlights.classList.remove('on');
    btnFlights.setAttribute('aria-expanded', 'false');
    if (globe.iso) globe.clearSelection(false);
    renderCard(null);
    globe.stopFlight();
    gameMenu.hidden = false;
    gameMenu.setAttribute('aria-hidden', 'false');
    renderGameMenu();
    gameMenuClose.focus({ preventScroll: true });
  }

  function closeGameMenu() {
    if (gameMenu.hidden) return;
    gameMenu.hidden = true;
    gameMenu.setAttribute('aria-hidden', 'true');
    $('btnQuiz').focus({ preventScroll: true });
  }

  gameAgeButtons.forEach(button => {
    button.addEventListener('click', () => {
      gameProgress.age = button.dataset.gameAge === 'older' ? 'older' : 'easy';
      saveGameProgress();
      renderGameMenu();
    });
  });
  gameMenuClose.onclick = closeGameMenu;
  gameMenu.addEventListener('pointerdown', event => {
    if (event.target === gameMenu) closeGameMenu();
  });

  // Chạm vùng biển trống trong lúc du lịch thì dừng du lịch.
  const _clearSelection = globe.clearSelection.bind(globe);
  globe.clearSelection = (zoomOut = false) => { stopTour(); _clearSelection(zoomOut); };
  btnCountries.onclick = () => openCountryDrawer(!countryDrawer.classList.contains('open'));
  btnFlights.onclick = () => {
    const open = flightPanel.hidden;
    hideAllPanels();
    flightStop.hidden = globe.flightProgress===null;
    if (open) {
      openCountryDrawer(false);
      if (globe.iso) flightFrom.value=globe.iso;
      if (!flightFrom.value) flightFrom.value='VNM';
      if (!flightTo.value || flightTo.value===flightFrom.value) flightTo.value=flightFrom.value==='JPN'?'AUS':'JPN';
    }
    flightPanel.hidden = !open;
    btnFlights.classList.toggle('on', open);
    btnFlights.setAttribute('aria-expanded', String(open));
  };
  $('flightClose').onclick=()=>btnFlights.click();
  function stopCountryFlight() {
    globe.stopFlight();
    flightHudActive = false;
    flightHud.hidden = true;
    flightPanel.hidden = true;
    btnFlights.classList.remove('on');
    btnFlights.setAttribute('aria-expanded', 'false');
  }
  flightStart.onclick = () => {
    const from = featureByIso.get(flightFrom.value);
    const to = featureByIso.get(flightTo.value);
    if (!from || !to || flightFrom.value === flightTo.value) {
      flightStart.textContent = 'Chọn hai quốc gia khác nhau';
      setTimeout(() => { flightStart.textContent = 'Cất cánh'; }, 1800);
      return;
    }
    stopTour();
    if (globe.iso) globe.clearSelection(false);
    if (globe.startFlight(from, to)) {
      const fromMeta = globe.metaFor(from), toMeta = globe.metaFor(to);
      const duration = globe.flightDurationSeconds;
      flightHudActive = true;
      flightHudLastSecond = -1;
      flightHudRoute.textContent = `✈ ${viCountryName(fromMeta)} → ${viCountryName(toMeta)}`;
      flightHudTimer.textContent = `0s / ${Math.ceil(duration)}s`;
      flightHudProgress.setAttribute('aria-valuenow', '0');
      flightHudFill.style.transform = 'scaleX(0)';
      flightHud.hidden = false;
      flightPanel.dataset.flightDurationSeconds = String(duration);
      flightPanel.dataset.flightProgress = '0';
      flightPanel.hidden = true;
      btnFlights.classList.remove('on');
      btnFlights.setAttribute('aria-expanded', 'false');
    }
  };
  flightStop.onclick = stopCountryFlight;
  flightStopHud.onclick = stopCountryFlight;
  countryClose.onclick = () => openCountryDrawer(false);
  countryShade.onclick = () => openCountryDrawer(false);
  countryFilter.oninput = () => renderCountryList();
  countryList.onclick = (e) => {
    const audioButton = e.target.closest('.countryAudio');
    if (audioButton) {
      e.stopPropagation();
      speakCountry(db.metaBy3.get(audioButton.dataset.iso));
      return;
    }
    const row = e.target.closest('.countryRow');
    if (row) {
      openCountryDrawer(false);
      if (row.dataset.iso === globe.iso) {
        // Pressing the active country again is an explicit selection toggle:
        // clear the highlight and return to the unrotated, fitted globe view.
        globe.clearSelection(false);
        globe.resetView();
      } else {
        globe.goToIso(row.dataset.iso);
      }
    }
  };
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    if (!gameMenu.hidden) closeGameMenu();
    else if (countryDrawer.classList.contains('open')) openCountryDrawer(false);
  });

  setLoading('Đang dựng bản đồ…');
  await new Promise(r => setTimeout(r, 30));
  await globe.buildLand((p) => setLoading(`Đang dựng bản đồ… ${Math.round(p * 100)}%`));

  buildLegend();
  buildCountryIndex();
  loading.hidden = true;

  // Staggered entrance for panels
  // Chỉ hiện dần gợi ý. Không tự mở bảng lớp/chú giải/tấm chi tiết khi mới vào.
  staggerEntrance([]);

  // Nhãn được vẽ lại mỗi khung hình; chỉ chạy khi thật sự có thay đổi.
  let lastDirty = true;
  globe.onFrame = () => {
    if (globe.state.dirty || lastDirty) {
      if (quiz.isOpen || globe.flightProgress!==null) labels.clear();
      else labels.update();
      lastDirty = false;
    }
    if (touring) updateTourUI();
    const progress = globe.flightProgress;
    if (flightHudActive && progress !== null) {
      const duration = globe.flightDurationSeconds || 20;
      const fraction = Math.max(0, Math.min(1, progress));
      const elapsedSecond = Math.floor(fraction * duration);
      flightHudFill.style.transform = `scaleX(${fraction})`;
      flightHudProgress.setAttribute('aria-valuenow', String(Math.round(fraction * 100)));
      flightPanel.dataset.flightProgress = String(fraction);
      if (elapsedSecond !== flightHudLastSecond) {
        flightHudTimer.textContent = `${elapsedSecond}s / ${Math.ceil(duration)}s`;
        flightHudLastSecond = elapsedSecond;
      }
    } else if (flightHudActive) {
      flightHudFill.style.transform = 'scaleX(1)';
      flightHudProgress.setAttribute('aria-valuenow', '100');
      flightHud.hidden = true;
      flightHudActive = false;
    }
  };

/* ---------- chú giải màu địa hình ---------- */
  function buildLegend() {
    $('lgList').innerHTML = Object.keys(LEGEND_VI).map(reg => {
      const base = terrainStart.get(reg);
      if (base == null) return '';
      // Count countries with this terrain type
      const n = db.metaBy3.size && db.wb?.forest ? (() => {
        let count = 0;
        for (const m of db.metaBy3.values()) {
          const iso = m?.cca3;
          if (!iso) continue;
          const fr = db.wb?.forest?.get?.(iso);
          if (!fr) continue;
          const v = fr.v;
          if ((reg === 'forest' && v >= 30) || (reg === 'arid' && v <= 10) || (reg === 'grassland' && v > 10 && v < 30)) {
            count++;
          }
        }
        return count;
      })() : 0;
      if (!n) return '';
      return `<div><i style="background:${palette[base+4]}"></i>${LEGEND_VI[reg]}</div>`;
    }).join('');
  }

  /* ---------- thẻ quốc gia (góc trái, icon + số liệu gọn) ---------- */
  function showAngle(value) {
    $('viewAngle').value = value;
    $('viewAngle').setAttribute('aria-valuetext', value + ' độ');
    $('angleValue').value = value + '°';
    for (const button of $('angleHelp').children) {
      button.setAttribute('aria-pressed', String(Number(button.dataset.angle) === value));
    }
  }
  $('viewAngle').oninput = e => {
    showAngle(e.target.valueAsNumber);
    globe.setViewAngle(e.target.valueAsNumber);
  };
  $('angleHelp').onclick = e => {
    const button = e.target.closest('[data-angle]');
    if (!button) return;
    const angle = Number(button.dataset.angle);
    showAngle(angle);
    globe.setViewAngle(angle);
  };

  function renderCard(m) {
    const card = $('card');
    if (!m) {
      card.classList.remove('show');
      return;
    }
    showAngle(45);
    $('cIcon').textContent = habitats[m.cca3]?.[3] || '';
    $('cFlag').innerHTML = flagHtml(m.cca2);
    $('cName').textContent = viCountryName(m);
    $('cSub').textContent = [...new Set([continentName(m), viRegionName(m.subregion)].filter(x=>x && x!=='—'))].join(' · ');

    const pop = db.wb.pop.get(m.cca3);
    set($('cArea'), fmtInt(m.area) + ' km²');
    set($('cPop'), pop ? human(pop.v) : '—');
    set($('cCap'), (m.capital || [])[0] || '—');

    card.classList.add('show');
    addStamp(m);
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
        `<li class="resItem"><button class="res" data-iso="${m.cca3}">
           <span class="fl">${flagHtml(m.cca2)}</span>
           <span class="nm">${markHit(viCountryName(m), q)}</span>
           <span class="sub">${esc(continentName(m))}</span>
         </button><button class="resAudio" data-iso="${m.cca3}" aria-label="Nghe tên ${esc(viCountryName(m))}">${SPEAKER_ICON}</button></li>`).join('') + '</ul>';
    }
    resIdx = -1;
    results.classList.add('show');
    searchInput.setAttribute('aria-expanded', 'true');
    results.querySelectorAll('.resAudio').forEach(button => {
      button.onclick = () => speakCountry(db.metaBy3.get(button.dataset.iso));
    });
    results.querySelectorAll('.res').forEach(b => {
      b.onclick = () => {
        searchInput.value = '';
        $('clear').classList.remove('show');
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

  /* ---------- hộ chiếu: lưu các nước đã xem ---------- */
  const PASS = 'earth3d:passport:v1';
  const passGet = () => {
    try {
      const saved = JSON.parse(localStorage.getItem(PASS) || '[]');
      return Array.isArray(saved) ? [...new Set(saved.filter(iso => typeof iso === 'string'
        && /^[A-Z]{3}$/.test(iso) && db.metaBy3.has(iso)))].slice(0, 250) : [];
    } catch { return []; }
  };
  const passSet = (values) => { try { localStorage.setItem(PASS, JSON.stringify(values)); } catch { } };

  function updatePass() {
    const a = passGet();
    const el = $('passCount');
    if (el) el.textContent = String(a.length);
  }

  function addStamp(m) {
    if (!m) return;
    const a = passGet();
    if (!a.includes(m.cca3)) { a.push(m.cca3); passSet(a); }
    updatePass();
  }

  function renderPassport() {
    const a = passGet();
    $('passSummary').textContent = `${a.length} quốc gia đã khám phá · ${gameProgress.stars} sao · ${gameProgress.rounds} vòng chơi`;
    const learnedCount = Object.values(gameProgress.learned).filter(value => value >= 3).length;
    const exploredContinents = new Set(a.map(iso => continentKey(db.metaBy3.get(iso)))
      .filter(key => ['Asia', 'Europe', 'Africa', 'North America', 'South America', 'Oceania'].includes(key)));
    const medals = [
      ['🧭', '5 chuyến đi', a.length >= 5],
      ['🌍', '20 quốc gia', a.length >= 20],
      ['⭐', '10 ngôi sao', gameProgress.stars >= 10],
      ['🏅', '3 vòng chơi', gameProgress.rounds >= 3],
      ['🎓', '5 nước đã nhớ', learnedCount >= 5],
      ['🗺️', 'Đủ 6 châu lục', exploredContinents.size >= 6],
    ];
    $('passMedals').replaceChildren(...medals.map(([icon, title, earned]) => {
      const item = document.createElement('div');
      item.className = `gameMedal${earned ? '' : ' locked'}`;
      item.setAttribute('aria-label', `${title}${earned ? ' — đã đạt' : ' — chưa đạt'}`);
      const badge = document.createElement('span');
      badge.textContent = icon;
      item.append(badge, document.createTextNode(title));
      return item;
    }));
    const grid = $('passGrid');
    grid.replaceChildren();
    for (const iso of a.slice().reverse().slice(0, 40)) {
      const m = db.metaBy3.get(iso);
      if (!m) continue;
      const stamp = document.createElement('div');
      stamp.className = `stamp${gameProgress.learned[iso] >= 3 ? ' mastered' : ''}`;
      stamp.innerHTML = flagHtml(m.cca2);
      const name = document.createElement('span');
      name.textContent = viCountryName(m);
      stamp.append(name);
      grid.append(stamp);
    }
  }

  updatePass();
  $('btnPassport').onclick = () => { renderPassport(); $('passport').hidden = false; };
  $('passClose').onclick = () => { $('passport').hidden = true; };
  $('passport').addEventListener('pointerdown', (e) => {
    if (e.target === $('passport')) $('passport').hidden = true;
  });

  /* ---------- nút công cụ ---------- */
  const togglePanel = (panel, btn) => {
    const on = panel.classList.contains('show');
    if(!flightPanel.hidden) btnFlights.click();
    hideAllPanels();
    btn.setAttribute('aria-expanded',String(!on));
    if (on) { panel.classList.remove('show'); btn.classList.remove('on'); }
    else { panel.classList.add('show'); btn.classList.add('on'); }
  };
  $('btnLayers').onclick = () => togglePanel($('layers'), $('btnLayers'));
  $('btnLegend').onclick = () => togglePanel($('legend'), $('btnLegend'));

  function closePopovers() {
    if(!flightPanel.hidden) btnFlights.click();
    hideAllPanels();
  }
  document.addEventListener('pointerdown',e=>{
    if (!e.target.closest('#layers,#legend,#flightPanel,#btnLayers,#btnLegend,#btnFlights')) closePopovers();
  });
  $('btnRandom').onclick = () => { stopTour(); randomCountry(); };
  $('btnReset').onclick = () => {
    stopTour();
    if (globe.flightProgress !== null) globe.recenterFlight();
    else globe.resetView();
    renderCard(null);
    syncCountryHighlight();
    labels.clear();
  };
  $('btnQuiz').onclick = openGameMenu;
  $('btnCardClose').onclick = () => { globe.clearSelection(false); globe.resetView(); };
  const voiceHelp = $('voiceHelp');
  const voiceMessage = $('voiceHelpMessage');
  let currentUtterance = null;

  function showVoiceHelp(message) {
    if (voiceMessage && message) voiceMessage.textContent = message;
    if (voiceHelp) voiceHelp.hidden = false;
  }
  function closeVoiceHelp() { if (voiceHelp) voiceHelp.hidden = true; }

  let currentAudio = null;
  function speakCountry(m) {
    const name = viCountryName(m);
    const file = countryAudioFiles[m.cca3];
    currentAudio?.pause();
    currentAudio = null;
    if (!file) { speak(name); return; }

    const audio = new Audio(new URL(`../audio/countries/${file}`, import.meta.url));
    currentAudio = audio;
    const fallback = () => {
      if (currentAudio !== audio) return;
      currentAudio = null;
      speak(name);
    };
    audio.onended = () => { if (currentAudio === audio) currentAudio = null; };
    audio.onerror = fallback;
    audio.play().catch(fallback);
  }

  $('btnSpeak').onclick = () => {
    const m = globe.iso ? db.metaBy3.get(globe.iso) : null;
    if (m) speakCountry(m);
  };

  $('voiceHelpClose').onclick = closeVoiceHelp;
  voiceHelp?.addEventListener('pointerdown', (e) => {
    if (e.target === voiceHelp) closeVoiceHelp();
  });
  $('voiceHelpTry').onclick = () => {
    closeVoiceHelp();
    const m = globe.iso ? db.metaBy3.get(globe.iso) : null;
    if (m) speakCountry(m);
  };

  function randomCountry() {
    // Ưu tiên nước đủ thông tin và đủ lớn để trẻ dễ nhìn thấy trên cầu.
    const pool = [...db.metaBy3.values()].filter(m => m.area > 15000 && m.capital?.length);
    if (!pool.length) return;
    globe.goToIso(pool[Math.floor(Math.random() * pool.length)].cca3);
  }

  /** Prefer Vietnamese voices when available, but still ask the OS to speak
      vi-VN when its voice list is late or incomplete instead of failing silently. */
  function speak(text) {
    if (!text) return;
    const synth = window.speechSynthesis;
    if (!synth || typeof window.SpeechSynthesisUtterance !== 'function') {
      showVoiceHelp('Thiết bị này chưa bật được chức năng đọc. Hãy bật dịch vụ chuyển văn bản thành giọng nói trong cài đặt hệ thống.');
      return;
    }

    try {
      synth.cancel();
      const utterance = new window.SpeechSynthesisUtterance(text);
      utterance.lang = 'vi-VN';
      utterance.rate = .92;
      utterance.pitch = 1;
      utterance.volume = 1;
      const vietnamese = synth.getVoices().find(v => /^vi([-_]|$)/i.test(v.lang));
      if (vietnamese) utterance.voice = vietnamese;

      currentUtterance = utterance;
      let started = false;
      const watchdog = setTimeout(() => {
        if (currentUtterance === utterance && !started) {
          showVoiceHelp('Chưa nhận được phản hồi từ dịch vụ đọc. Hãy kiểm tra hoặc tải giọng Tiếng Việt trong cài đặt văn bản thành giọng nói.');
        }
      }, 5000);
      utterance.onstart = () => { started = true; clearTimeout(watchdog); closeVoiceHelp(); };
      utterance.onerror = (event) => {
        clearTimeout(watchdog);
        if (currentUtterance !== utterance || ['canceled', 'interrupted'].includes(event.error)) return;
        showVoiceHelp('Dịch vụ đọc không phát được âm thanh. Hãy kiểm tra âm lượng và giọng Tiếng Việt trong cài đặt văn bản thành giọng nói.');
      };
      synth.speak(utterance);
      if (synth.paused) synth.resume();
    } catch (error) {
      console.warn('speech', error);
      showVoiceHelp('Không thể khởi động dịch vụ đọc trên thiết bị này.');
    }
  }

  function speakGreeting(text, lang) {
    const synth = window.speechSynthesis;
    if (!text || !synth || typeof window.SpeechSynthesisUtterance !== 'function') {
      speak(text);
      return;
    }
    try {
      synth.cancel();
      const utterance = new window.SpeechSynthesisUtterance(text);
      utterance.lang = lang || 'vi-VN';
      utterance.rate = .9;
      const voice = synth.getVoices().find(item => item.lang?.toLowerCase() === utterance.lang.toLowerCase());
      if (voice) utterance.voice = voice;
      synth.speak(utterance);
      if (synth.paused) synth.resume();
    } catch (error) {
      console.warn('greeting speech', error);
      speak(text);
    }
  }

/* ---------- công tắc lớp hiển thị ---------- */
  const LAYERS = [
    ['swWater', 'water', false],
    ['swInland', 'inland', false],
    ['swRelief', 'relief', true],
    ['swAtmo', 'atmo', false],
    ['swGeo', 'geo', false],
    ['swGrid', 'grid', true],
    ['swScenery', 'scenery', false],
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

  /* ---------- phím tắt ---------- */
  addEventListener('keydown', (e) => {
    if (e.target.tagName === 'INPUT' || quiz.isOpen || !gameMenu.hidden) return;
    if ((!$('passport').hidden || !voiceHelp.hidden || e.target.tagName==='SELECT') && e.key!=='Escape') return;
    const k = e.key.toLowerCase();
    if (k === '/') { e.preventDefault(); searchInput.focus(); }
    else if (k === 'r') randomCountry();
    else if (k === 'h') globe.clearSelection(false), globe.resetView(), renderCard(null);
    else if (k === 'l') $('btnLegend').click();
    else if (k === 'y') $('btnLayers').click();
    else if (k === 'q') openGameMenu();
    else if (k === 'escape') { closePopovers(); closeResults(); $('passport').hidden=true; closeVoiceHelp(); }
  });

  // Diagnostic for tools/model-check.mjs; does not drive app state.
  window.__earthModels = () => globe.modelActors().map(a => ({
    id: a.spec.id, model: a.spec.model, iso: a.spec.iso, clip: a.clip,
    lod: a.lod, lodSwitches: a.lodSwitches, visible: a.visible, phase: a.phase,
    pixels: a.pixels, position: a.anchor.position.toArray(),
    lat: a.pose.lat, lon: a.pose.lon, u: a.pose.u, altitude: a.pose.altitude, yaw: a.pose.yaw,
    lodVisible: a.lods?.lod0
      ? { lod0: a.lods.lod0.visible, lod1: a.lods.lod1.visible }
      : { lod0: a.scene.visible, lod1: false },
  }));
  window.__earthLandmarks = () => globe.landmarks().map(p => ({
    id: p.spec.id, model: p.spec.model, iso: p.spec.iso || null,
    ocean: !!p.spec.ocean, visible: p.anchor.visible,
    position: p.anchor.position.toArray(), animated: !!p.mixer,
  }));
  window.__earthRender = () => globe.renderInfo();

  /* ---------- nút về góc nhìn đầu (Android) ---------- */
  window.__earthBack = () => {
    if (!gameMenu.hidden) { closeGameMenu(); return true; }
    if (quiz.isOpen) { quiz.hide(); return true; }
    if (!voiceHelp.hidden) { closeVoiceHelp(); return true; }
    if (!$('passport').hidden) { $('passport').hidden=true; return true; }
    if (countryDrawer.classList.contains('open')) {openCountryDrawer(false); return true;}
    if (!flightPanel.hidden || document.querySelector('.layers.show,.legend.show')) {closePopovers();return true;}
    if (flightHudActive) {stopCountryFlight();return true;}
    if ($('card').classList.contains('show')) { $('btnCardClose').click(); return true; }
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
