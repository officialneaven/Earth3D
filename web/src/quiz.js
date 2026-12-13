/* ============================================================================
   quiz.js — Game modes from earth3s_kids_v2_6, integrated with the current app.
   Every round uses the locally loaded country catalog; no remote game data.
   ========================================================================== */
import { db, viCountryName, continentName, viRegionName, flagEmoji } from './data.js';

const modeIcon = (paths) => `<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">${paths}</svg>`;

export const GAME_MODES = [
  { id: 'flag', icon: modeIcon('<path d="M5 21V4m1 1h12l-3 4 3 4H6"/>'), title: 'Tìm lá cờ', description: 'Nghe tên nước rồi chọn lá cờ.' },
  { id: 'reverse', icon: modeIcon('<path d="M5 21V4m1 1h12l-3 4 3 4H6M9 16h9l-2 3"/>'), title: 'Cờ nước nào?', description: 'Nhìn lá cờ và đoán tên nước.' },
  { id: 'map', icon: modeIcon('<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a15 15 0 0 1 0 18m0-18a15 15 0 0 0 0 18"/>'), title: 'Đoán quốc gia', description: 'Tìm tên nước đang sáng trên địa cầu.' },
  { id: 'landmark', icon: modeIcon('<path d="m3 9 9-5 9 5M5 20h14M7 10v8m5-8v8m5-8v8M4 21h16"/>'), title: 'Kỳ quan thế giới', description: 'Kỳ quan nổi tiếng nằm ở đâu?' },
  { id: 'animal', icon: modeIcon('<path d="M12 14c-3.5 0-6 2.1-6 4.5 0 1.5 1.2 2.5 3 2.5h6c1.8 0 3-1 3-2.5 0-2.4-2.5-4.5-6-4.5Z"/><circle cx="5.5" cy="9" r="1.7"/><circle cx="9.5" cy="6.5" r="1.7"/><circle cx="14.5" cy="6.5" r="1.7"/><circle cx="18.5" cy="9" r="1.7"/>'), title: 'Bạn thú đi đâu?', description: 'Tìm quê hương của các loài vật.' },
  { id: 'capital', icon: modeIcon('<path d="M4 21V9h6v12m4 0V4h6v17M2 21h20M6 12h2m-2 3h2m8-7h2m-2 4h2m-2 4h2"/>'), title: 'Bé tìm thủ đô', description: 'Nghe tên thủ đô, tìm quốc gia.', minAge: 'older' },
  { id: 'touch', icon: modeIcon('<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="3"/><path d="m20 4 2 2-6 6"/>'), title: 'Tìm trên địa cầu', description: 'Chạm đúng quốc gia trên bản đồ.', minAge: 'older' },
  { id: 'continent', icon: modeIcon('<path d="m3 6 6-3 6 3 6-3v15l-6 3-6-3-6 3V6Zm6-3v15m6-12v15"/>'), title: 'Châu lục nào?', description: 'Tìm nước thuộc châu lục được hỏi.' },
  { id: 'greeting', icon: modeIcon('<path d="M20 11.5a7.5 7.5 0 0 1-7.5 7.5H7l-4 2v-5.5A7.5 7.5 0 1 1 20 11.5Z"/><path d="M8 11h.01M12 11h.01M16 11h.01"/>'), title: 'Xin chào thế giới', description: 'Nghe lời chào và tìm quốc gia.' },
  { id: 'nature', icon: modeIcon('<path d="M3 17h18M5 17l4-7 3 4 3-6 5 9M7 21h10"/>'), title: 'Biển hay đất liền?', description: 'Tìm nước có biển hoặc nước nội lục.' },
  { id: 'explore', icon: modeIcon('<circle cx="12" cy="12" r="9"/><path d="m15.5 8.5-2.4 5.1-4.6 2 2-4.7 5-2.4Z"/>'), title: 'Khám phá tự do', description: 'Tự xoay và khám phá địa cầu.' },
];

const EASY_ISOS = new Set([
  'VNM', 'THA', 'JPN', 'KOR', 'CHN', 'IND', 'AUS', 'USA', 'CAN', 'BRA', 'EGY',
  'FRA', 'GBR', 'ITA', 'DEU', 'ESP', 'MEX', 'ARG', 'IDN', 'PHL', 'KHM', 'SGP',
  'LAO', 'NPL', 'CHE',
]);
const ANIMALS = {
  CHN: ['🐼', 'Gấu trúc lớn', 'Gấu trúc lớn sống tự nhiên ở Trung Quốc.'],
  AUS: ['🦘', 'Chuột túi kangaroo', 'Úc nổi tiếng với chuột túi kangaroo.'],
  NZL: ['🐦', 'Chim kiwi', 'Chim kiwi là loài chim bản địa của New Zealand.'],
  THA: ['🐘', 'Voi châu Á', 'Thái Lan nổi tiếng với voi châu Á.'],
  KEN: ['🦒', 'Hươu cao cổ', 'Kenya có những khu bảo tồn hươu cao cổ.'],
  CAN: ['🦫', 'Hải ly', 'Hải ly là một loài vật biểu tượng của Canada.'],
  USA: ['🦅', 'Đại bàng đầu trắng', 'Đại bàng đầu trắng là biểu tượng của Mỹ.'],
  IND: ['🐅', 'Hổ Bengal', 'Ấn Độ có nhiều hổ Bengal hoang dã.'],
  BRA: ['🦜', 'Vẹt Amazon', 'Brazil có nhiều loài vẹt trong rừng Amazon.'],
  EGY: ['🐪', 'Lạc đà', 'Lạc đà thích nghi với khí hậu khô nóng ở Ai Cập.'],
  ZAF: ['🦁', 'Sư tử châu Phi', 'Nam Phi có nhiều loài thú lớn.'],
  RUS: ['🐻', 'Gấu nâu', 'Nga có nhiều khu rừng rộng lớn.'],
  MEX: ['🦋', 'Bướm vua', 'Mexico nổi tiếng với đàn bướm vua di cư.'],
  IDN: ['🦎', 'Rồng Komodo', 'Indonesia là quê hương của rồng Komodo.'],
  NOR: ['🐳', 'Cá voi', 'Cá voi thường xuất hiện ở vùng biển lạnh Na Uy.'],
  ISL: ['🦭', 'Hải cẩu', 'Iceland có nhiều hải cẩu bên bờ biển.'],
  MYS: ['🐯', 'Hổ Mã Lai', 'Malaysia có rừng mưa nhiệt đới rộng lớn.'],
  TZA: ['🦓', 'Ngựa vằn', 'Tanzania có những đồng cỏ rộng lớn.'],
};
const LANDMARKS = {
  FRA: ['🗼', 'Tháp Eiffel'], EGY: ['🔺', 'Kim tự tháp Giza'], CHN: ['🧱', 'Vạn Lý Trường Thành'],
  USA: ['🗽', 'Tượng Nữ thần Tự do'], JPN: ['🗻', 'Núi Phú Sĩ'], ITA: ['🏛️', 'Đấu trường Colosseum'],
  IND: ['🕌', 'Đền Taj Mahal'], AUS: ['🎭', 'Nhà hát Opera Sydney'], GBR: ['🕰️', 'Tháp Big Ben'],
  KHM: ['🏛️', 'Đền Angkor Wat'], BRA: ['⛰️', 'Tượng Chúa Cứu Thế'], VNM: ['⛰️', 'Vịnh Hạ Long'],
  ESP: ['🏰', 'Nhà thờ Sagrada Família'], DEU: ['🏛️', 'Cổng Brandenburg'], RUS: ['🎨', 'Nhà thờ Thánh Basil'],
  MEX: ['🛕', 'Chichén Itzá'], ARG: ['🗼', 'Tháp Obelisco'], SGP: ['🌳', 'Gardens by the Bay'],
  ARE: ['🏙️', 'Burj Khalifa'], GRC: ['🏛️', 'Đền Parthenon'], TUR: ['🕌', 'Hagia Sophia'],
};
const GREETINGS = {
  VNM: ['Xin chào!', 'vi-VN'], USA: ['Hello!', 'en-US'], GBR: ['Hello!', 'en-GB'],
  FRA: ['Bonjour!', 'fr-FR'], DEU: ['Hallo!', 'de-DE'], ESP: ['¡Hola!', 'es-ES'],
  ITA: ['Ciao!', 'it-IT'], BRA: ['Olá!', 'pt-BR'], RUS: ['Привет!', 'ru-RU'],
  CHN: ['你好！', 'zh-CN'], JPN: ['こんにちは！', 'ja-JP'], KOR: ['안녕하세요!', 'ko-KR'],
  THA: ['สวัสดี!', 'th-TH'], IND: ['नमस्ते!', 'hi-IN'], ARE: ['مرحبًا!', 'ar-SA'],
  TUR: ['Merhaba!', 'tr-TR'], GRC: ['Γεια σου!', 'el-GR'], NLD: ['Hallo!', 'nl-NL'],
  MEX: ['¡Hola!', 'es-MX'], CAN: ['Hello!', 'en-CA'], KHM: ['សួស្តី!', 'km-KH'],
  IDN: ['Halo!', 'id-ID'], NOR: ['Hallo!', 'nb-NO'], NZL: ['Kia ora!', 'mi-NZ'],
  POL: ['Cześć!', 'pl-PL'], FIN: ['Hei!', 'fi-FI'], ISR: ['שלום!', 'he-IL'],
  PRT: ['Olá!', 'pt-PT'], SWE: ['Hej!', 'sv-SE'], SAU: ['مرحبًا!', 'ar-SA'],
};
const MIXED_TYPES = ['flag', 'capital', 'area', 'continent', 'region', 'pop'];
const PRAISE = ['Chính xác!', 'Tuyệt vời!', 'Đúng rồi!', 'Giỏi lắm!', 'Chuẩn!'];
const MISS = ['Chưa đúng', 'Xem lại nhé', 'Gần đúng rồi', 'Thử lại nha'];
const shuffle = (input) => {
  const values = [...input];
  for (let i = values.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [values[i], values[j]] = [values[j], values[i]];
  }
  return values;
};
const pick = (items) => items[Math.floor(Math.random() * items.length)];
const nf = new Intl.NumberFormat('vi-VN');

function agePool(age) {
  const countries = [...db.metaBy3.values()].filter(m =>
    m.cca3 && m.cca2 && m.area > 0 && m.name?.common
    && !m.name.common.startsWith('United Nations')
    && !m.name.common.includes('minor outlying'));
  if (age !== 'easy') return countries;
  const easy = countries.filter(m => EASY_ISOS.has(m.cca3));
  return easy.length >= 2 ? easy : countries;
}

export function createQuiz(options) {
  const { host, globe, onFly, onFlyContinent } = options;
  const onClearSelection = options.onClearSelection || (() => {});
  const onCorrect = options.onCorrect || (() => {});
  const onRoundComplete = options.onRoundComplete || (() => {});
  const onSpeak = options.onSpeak || (() => {});
  const el = {
    root: host,
    score: host.querySelector('[data-q="score"]'),
    stage: host.querySelector('[data-q="stage"]'),
    stem: host.querySelector('[data-q="stem"]'),
    stim: host.querySelector('[data-q="stim"]'),
    stimIcon: host.querySelector('[data-q="stimIcon"]'),
    stimCap: host.querySelector('[data-q="stimCap"]'),
    stimSpeak: host.querySelector('[data-q="stimSpeak"]'),
    opts: host.querySelector('[data-q="opts"]'),
    msg: host.querySelector('[data-q="msg"]'),
    next: host.querySelector('[data-q="next"]'),
    done: host.querySelector('[data-q="done"]'),
  };

  const mappedIsos = new Set(db.features
    .map(feature => db.metaByNum.get(String(feature.id).padStart(3, '0'))?.cca3)
    .filter(Boolean));
  let open = false, mode = 'mixed', age = 'easy', q = null, answered = false;
  let total = 0, correct = 0, streak = 0, roundLength = 8, targets = [], roundPool = [];
  let touchAnswered = false;

  function modePool(gameMode, sourcePool = roundPool) {
    if (gameMode === 'animal') return sourcePool.filter(m => ANIMALS[m.cca3]);
    if (gameMode === 'landmark') return sourcePool.filter(m => LANDMARKS[m.cca3]);
    if (gameMode === 'capital') return sourcePool.filter(m => m.capital?.length);
    if (gameMode === 'greeting') return sourcePool.filter(m => GREETINGS[m.cca3]);
    if (gameMode === 'nature') return sourcePool.filter(m => typeof m.landlocked === 'boolean');
    if (gameMode === 'touch' || gameMode === 'map') return sourcePool.filter(m => mappedIsos.has(m.cca3));
    return sourcePool;
  }

  function distractors(target, gameMode, sourcePool) {
    let choices = sourcePool.filter(m => m.cca3 !== target.cca3);
    if (gameMode === 'continent') {
      const different = choices.filter(m => continentName(m) !== continentName(target));
      if (different.length) choices = different;
    } else if (gameMode === 'nature') {
      const different = choices.filter(m => m.landlocked !== target.landlocked);
      if (different.length) choices = different;
    } else if (gameMode === 'greeting') {
      const language = GREETINGS[target.cca3]?.[1].split('-')[0];
      const distinct = choices.filter(m => GREETINGS[m.cca3]
        && GREETINGS[m.cca3][1].split('-')[0] !== language
        && GREETINGS[m.cca3][0] !== GREETINGS[target.cca3][0]);
      if (distinct.length) choices = distinct;
    }
    return shuffle(choices).slice(0, age === 'easy' ? 1 : 2);
  }

  function mixedQuestion(target) {
    const availableTypes = MIXED_TYPES.filter(type => type !== 'capital' || target.capital?.length)
      .filter(type => type !== 'pop' || db.wb.pop.has(target.cca3));
    const type = pick(availableTypes.length ? availableTypes : ['continent']);
    const opts = distractors(target, type, roundPool);
    switch (type) {
      case 'capital': {
        const city = target.capital?.[0];
        if (!city) return mixedQuestion(target);
        return { mode: type, target, stem: `${city} là thủ đô của nước nào?`, opts, cap: `${city} · thủ đô`, explain: `${city} là thủ đô của ${viCountryName(target)}.` };
      }
      case 'area': {
        const areaTarget = pick([...roundPool].sort((a, b) => (b.area || 0) - (a.area || 0)).slice(0, Math.max(4, age === 'easy' ? 8 : 16)));
        const smaller = shuffle(roundPool.filter(country => country.cca3 !== areaTarget.cca3 && country.area < areaTarget.area))
          .slice(0, age === 'easy' ? 1 : 2);
        return { mode: type, target: areaTarget, stem: 'Nước nào có diện tích lớn nhất?', opts: smaller,
          cap: 'So sánh diện tích', explain: `${viCountryName(areaTarget)} có diện tích ${nf.format(areaTarget.area)} km².` };
      }
      case 'continent': return { mode: type, target, stem: `${viCountryName(target)} nằm ở châu lục nào?`, opts, icon: flagEmoji(target.cca2), cap: 'Châu lục', explain: `${viCountryName(target)} thuộc ${continentName(target)}.` };
      case 'region': return { mode: type, target, stem: `${viCountryName(target)} nằm ở khu vực nào?`, opts, icon: flagEmoji(target.cca2), cap: 'Khu vực', explain: `${viCountryName(target)} thuộc ${viRegionName(target.subregion)}.` };
      case 'pop': {
        const rec = db.wb.pop.get(target.cca3);
        return rec ? { mode: type, target, stem: 'Nước nào có dân số đông nhất?', opts, cap: 'Dân số', explain: `${viCountryName(target)}: ${nf.format(Math.round(rec.v))} người (${rec.y}).` }
          : mixedQuestion(target);
      }
      default: return { mode: 'reverse', target, stem: 'Đây là lá cờ của nước nào?', opts, icon: flagEmoji(target.cca2), cap: 'Nhìn lá cờ', explain: `${viCountryName(target)} · ${continentName(target)}` };
    }
  }

  function buildQuestion(gameMode, target) {
    if (gameMode === 'mixed') return mixedQuestion(target);
    const sourcePool = modePool(gameMode);
    const opts = distractors(target, gameMode, sourcePool);
    const flag = flagEmoji(target.cca2);
    switch (gameMode) {
      case 'flag': return { mode: gameMode, target, stem: `Cờ của ${viCountryName(target)} ở đâu?`, opts, flagAnswers: true, cap: 'Chọn đúng lá cờ', explain: `${viCountryName(target)} · ${continentName(target)}` };
      case 'reverse': return { mode: gameMode, target, stem: 'Đây là lá cờ của nước nào?', opts, icon: flag, cap: 'Nhìn lá cờ', explain: `${viCountryName(target)} · ${continentName(target)}` };
      case 'map': return { mode: gameMode, target, stem: 'Quốc gia nào đang sáng trên địa cầu?', opts, icon: '🌍', cap: 'Nhìn phần đất được tô sáng', explain: `${viCountryName(target)} thuộc ${continentName(target)}.` };
      case 'landmark': {
        const [icon, name] = LANDMARKS[target.cca3];
        return { mode: gameMode, target, stem: `${name} nằm ở quốc gia nào?`, opts, icon, cap: name, explain: `${name} là một địa danh nổi tiếng của ${viCountryName(target)}.` };
      }
      case 'animal': {
        const [icon, name, fact] = ANIMALS[target.cca3];
        return { mode: gameMode, target, stem: `Loài vật nào gắn với quốc gia này?`, opts, icon, cap: name, explain: fact };
      }
      case 'capital': {
        const city = target.capital?.[0] || '—';
        return { mode: gameMode, target, stem: `${city} là thủ đô của quốc gia nào?`, opts, cap: 'Tên thủ đô', explain: `${city} là thủ đô của ${viCountryName(target)}.` };
      }
      case 'continent': return { mode: gameMode, target, stem: `Nước nào thuộc ${continentName(target)}?`, opts, icon: '🗺️', cap: continentName(target), explain: `${viCountryName(target)} thuộc ${continentName(target)}.` };
      case 'greeting': {
        const [greeting, lang] = GREETINGS[target.cca3];
        return { mode: gameMode, target, stem: 'Lời chào này thuộc quốc gia nào?', opts, icon: greeting, cap: 'Nhấn loa để nghe lời chào', speech: { text: greeting, lang }, explain: `${greeting} là lời chào của ${viCountryName(target)}.` };
      }
      case 'nature': return { mode: gameMode, target, stem: target.landlocked ? 'Quốc gia nào không giáp biển?' : 'Quốc gia nào có đường bờ biển?', opts, icon: target.landlocked ? '🏔️' : '🏝️', cap: target.landlocked ? 'Nước nội lục' : 'Quốc gia ven biển', explain: target.landlocked ? `${viCountryName(target)} không giáp biển.` : `${viCountryName(target)} có đường bờ biển.` };
      case 'touch': return { mode: gameMode, target, stem: `Chạm vào ${viCountryName(target)} trên địa cầu`, opts: [], icon: '👆', cap: 'Hãy tìm quốc gia trên bản đồ', explain: `Đúng rồi! Đây là ${viCountryName(target)}.` };
      default: return mixedQuestion(target);
    }
  }

  function updateScore() {
    el.score.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true">'
      + '<path d="M12 2l2.9 6.3 6.6.9-4.8 4.7 1.2 6.6L12 17.4 6.1 20.5l1.2-6.6L2.5 9.2l6.6-.9z"/>'
      + `</svg><span>${correct}/${total}</span><span class="sep">·</span><span>🔥 ${streak}</span>`;
  }

  function renderOptions() {
    el.opts.replaceChildren();
    if (q.mode === 'touch') {
      el.opts.hidden = true;
      return;
    }
    el.opts.hidden = false;
    q.options.forEach((m, index) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = `opt-b${q.flagAnswers ? ' flag-answer' : ''}`;
      button.dataset.iso = m.cca3;
      if (q.flagAnswers) {
        button.textContent = flagEmoji(m.cca2);
        button.setAttribute('aria-label', `Cờ ${viCountryName(m)}`);
      } else {
        const icon = document.createElement('span');
        icon.className = 'em';
        icon.textContent = flagEmoji(m.cca2);
        const name = document.createElement('span');
        name.className = 't';
        name.textContent = `${index + 1}. ${viCountryName(m)}`;
        button.append(icon, name);
        button.setAttribute('aria-label', viCountryName(m));
      }
      button.addEventListener('click', () => answer(m.cca3, button));
      el.opts.append(button);
    });
  }

  function renderQuestion() {
    if (!q) return;
    answered = false;
    touchAnswered = false;
    el.msg.textContent = '';
    el.msg.className = 'qmsg';
    el.done.hidden = true;
    el.stage.hidden = false;
    el.next.disabled = true;
    el.next.textContent = total >= roundLength ? 'Xem kết quả' : 'Câu sau';
    el.stem.textContent = q.stem;
    const hasStimulus = !!(q.icon || q.cap || q.speech);
    el.stim.hidden = !hasStimulus;
    el.stimIcon.textContent = q.icon || '';
    el.stimCap.textContent = q.cap || '';
    el.stimSpeak.hidden = !q.speech;
    if (q.speech) el.stimSpeak.onclick = () => onSpeak(q.speech.text, q.speech.lang);
    el.root.classList.toggle('touch-mode', q.mode === 'touch');
    el.root.classList.toggle('flag-mode', q.flagAnswers);
    renderOptions();
    updateScore();
    if (q.mode === 'map') onFly?.(q.target.cca3);
    else if (q.mode === 'touch') { onClearSelection(); onFlyContinent?.(q.target); }
    else onClearSelection();
  }

  function next() {
    const target = targets[total];
    if (!target) { finish(); return; }
    q = buildQuestion(mode, target);
    q.options = shuffle([q.target, ...(q.opts || [])]).slice(0, age === 'easy' ? 2 : 3);
    total++;
    renderQuestion();
  }

  function finish() {
    el.stage.hidden = true;
    el.opts.hidden = true;
    el.done.hidden = false;
    el.msg.textContent = '';
    el.root.classList.remove('touch-mode', 'flag-mode');
    const pct = total ? Math.round((correct / total) * 100) : 0;
    const face = pct >= 90 ? '🏆' : pct >= 70 ? '🎉' : pct >= 50 ? '👍' : '💪';
    const word = pct >= 90 ? 'Xuất sắc! Bạn nắm rất chắc.' : pct >= 70 ? 'Giỏi lắm! Chơi thêm để nhớ kỹ hơn.'
      : pct >= 50 ? 'Khá rồi! Thử lại để học nhanh hơn.' : 'Cứ luyện tập, sẽ nhớ ngay thôi.';
    el.done.innerHTML = `<div class="em">${face}</div><h4>Hoàn thành!</h4><div class="bigScore">${correct}<small>/${total}</small></div><p>${word}</p>`;
    el.next.disabled = false;
    el.next.textContent = 'Chơi lại';
    onRoundComplete({ mode, age, correct, total });
  }

  function start(nextMode = 'mixed', nextAge = 'easy') {
    const pickedAge = nextAge === 'older' ? 'older' : 'easy';
    const pickedMode = GAME_MODES.some(game => game.id === nextMode) || nextMode === 'mixed' ? nextMode : 'mixed';
    if (pickedMode === 'explore') return false;
    if (pickedAge === 'easy' && ['capital', 'touch'].includes(pickedMode)) return false;
    mode = pickedMode;
    age = pickedAge;
    roundPool = agePool(age);
    const validTargets = modePool(mode, roundPool);
    if (validTargets.length < 2) return false;
    roundLength = Math.min(age === 'easy' ? 8 : 12, validTargets.length);
    const prioritized = shuffle(validTargets).sort((a, b) => (a.area || 0) - (b.area || 0));
    targets = shuffle(prioritized).slice(0, roundLength);
    total = 0; correct = 0; streak = 0; q = null;
    open = true;
    el.root.dataset.mode = mode;
    el.root.dataset.age = age;
    el.root.setAttribute('aria-label', GAME_MODES.find(game => game.id === mode)?.title || 'Thử thách tổng hợp');
    el.root.classList.add('show');
    el.root.setAttribute('aria-hidden', 'false');
    next();
    return true;
  }

  function answer(iso, button = null) {
    if (!q || answered) return false;
    const ok = iso === q.target.cca3;
    if (!ok) {
      if (button) { button.classList.add('no'); button.disabled = true; }
      el.msg.className = 'qmsg no';
      el.msg.textContent = `${pick(MISS)}. Thử lại nhé!`;
      return false;
    }
    answered = true;
    correct++;
    streak++;
    const target = q.target;
    el.msg.className = 'qmsg ok';
    el.msg.textContent = `${pick(PRAISE)} ${q.explain}`;
    if (button) button.classList.add('ok');
    for (const choice of el.opts.querySelectorAll('button')) choice.disabled = true;
    el.next.disabled = false;
    updateScore();
    onCorrect(target, { mode, streak, age });
    if (q.mode !== 'touch') onFly?.(target.cca3);
    return true;
  }

  function answerCountry(iso) {
    if (!open || q?.mode !== 'touch' || touchAnswered) return false;
    touchAnswered = true;
    const ok = answer(iso);
    if (!ok) touchAnswered = false;
    return ok;
  }

  function hide() {
    open = false;
    el.root.classList.remove('show', 'touch-mode', 'flag-mode');
    el.root.setAttribute('aria-hidden', 'true');
  }

  el.next.onclick = () => {
    if (el.done.hidden === false) { start(mode, age); return; }
    if (!answered) return;
    if (total >= roundLength) finish();
    else next();
  };
  el.root.querySelector('[data-close]')?.addEventListener('click', hide);

  addEventListener('keydown', (event) => {
    if (!open) return;
    if (event.key === 'Escape') { hide(); return; }
    const number = '1234'.indexOf(event.key);
    if (number >= 0 && !answered) {
      const button = el.opts.querySelectorAll('button')[number];
      if (button) { button.click(); event.preventDefault(); }
    } else if ((event.key === ' ' || event.key === 'Enter') && answered && !el.next.disabled) {
      el.next.click(); event.preventDefault();
    }
  });

  return {
    start,
    show: (nextMode = 'mixed', nextAge = 'easy') => start(nextMode, nextAge),
    hide,
    get isOpen() { return open; },
    get isTouchMode() { return open && q?.mode === 'touch' && !answered; },
    get targetIso() { return q?.target?.cca3 || null; },
    answerCountry,
    canStart: (gameMode, gameAge) => !(gameAge !== 'older' && ['capital', 'touch'].includes(gameMode))
      && modePool(gameMode, agePool(gameAge)).length > 1,
    toggle() { open ? hide() : start('mixed', age); },
  };
}
