/* ============================================================================
   quiz.js — CHẾ ĐỘ HỎI ĐÁP (phần "dạy học").
   6 dạng câu hỏi, mỗi dạng lấy từ dữ liệu thật đang có trong app:
     1. Cờ của nước nào?        (flag -> tên)
     2. Thủ đô của nước nào?    (capital -> tên)
     3. Nước nào có diện tích lớn nhất trong các lựa chọn?
     4. Nước X nằm ở châu lục nào?
     5. Nước X thuộc khu vực nào?
     6. Nước nào có dân số đông nhất?
   Nguyên tắc: luôn có 4 lựa chọn, trong đó đúng 1 và 3 sai gần giống
   (cùng châu lục / cùng khu vực) để câu hỏi có sức phân biệt thật.
   ========================================================================== */
import { db, viCountryName, continentName, viRegionName, flagEmoji } from './data.js';

const TYPES = ['flag', 'capital', 'area', 'continent', 'region', 'pop'];
const PRAISE = ['Chính xác!', 'Tuyệt vời!', 'Đúng rồi!', 'Giỏi lắm!', 'Chuẩn!'];
const MISS = ['Chưa đúng', 'Xem lại nhé', 'Gần đúng rồi', 'Thử lại nha'];

const shuffle = (arr) => {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
};
const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
const nf = new Intl.NumberFormat('vi-VN');

function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, c =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

export function createQuiz({ host, globe, onFly }) {
  /* Ứng viên hợp lệ để hỏi: bỏ quần đảo rất nhỏ và các thực thể không phải nước. */
  const pool = [...db.metaBy3.values()].filter(m =>
    m.cca3 && m.cca2 && m.area > 1000 && m.name?.common
    && !m.name.common.startsWith('United Nations')
    && !m.name.common.includes('minor outlying'));

  const el = {
    root: host,
    score: host.querySelector('[data-q="score"]'),
    stage: host.querySelector('[data-q="stage"]'),
    stem: host.querySelector('[data-q="stem"]'),
    stim: host.querySelector('[data-q="stim"]'),
    stimIcon: host.querySelector('[data-q="stimIcon"]'),
    stimCap: host.querySelector('[data-q="stimCap"]'),
    opts: host.querySelector('[data-q="opts"]'),
    msg: host.querySelector('[data-q="msg"]'),
    next: host.querySelector('[data-q="next"]'),
    done: host.querySelector('[data-q="done"]'),
  };

  let open = false, q = null, answered = false;
  let total = 0, correct = 0, streak = 0;

  /** Chọn 3 nước sai, ưu tiên cùng châu lục với nước đúng. */
  function distractors(m) {
    const same = pool.filter(x => x.cca3 !== m.cca3 && continentName(x) === continentName(m));
    const others = pool.filter(x => x.cca3 !== m.cca3 && continentName(x) !== continentName(m));
    const near = shuffle(same).slice(0, 2);
    const far = shuffle(others).slice(0, 3 - near.length);
    return shuffle([...near, ...far]).filter(Boolean);
  }

  function build(type) {
    const m = pick(pool);
    const opts = distractors(m);
    const flag = m.flag || flagEmoji(m.cca2);

    switch (type) {
      case 'flag':
        return {
          stem: 'Đây là cờ của nước nào?',
          stim: { icon: flag, cap: '' },
          opts: shuffle([m, ...opts]),
          answer: m.cca3,
          explain: `${viCountryName(m)} · ${continentName(m)}`,
        };

      case 'capital': {
        const city = (m.capital || [])[0];
        if (!city) return build('continent');
        return {
          stem: `${city} là thủ đô của nước nào?`,
          stim: null,
          opts: shuffle([m, ...opts]),
          answer: m.cca3,
          explain: `${city} là thủ đô của ${viCountryName(m)}.`,
        };
      }

      case 'area': {
        // Chọn đối thủ có diện tích gần bằng để câu hỏi không quá dễ.
        const sized = pool.filter(x => x.area > 0 && x.cca3 !== m.cca3);
        const rival = pick(sized.filter(x =>
          Math.abs(x.area - m.area) / Math.max(x.area, m.area) < .35));
        const wrong = rival
          ? [rival, ...shuffle(sized.filter(x => x.cca3 !== rival.cca3)).slice(0, 2)]
          : opts;
        return {
          stem: 'Nước nào có diện tích lớn nhất?',
          stim: null,
          opts: shuffle([m, ...wrong]).slice(0, 4),
          answer: m.cca3,
          explain: `${viCountryName(m)}: ${nf.format(m.area)} km².`,
        };
      }

      case 'continent':
        return {
          stem: `${viCountryName(m)} nằm ở đâu?`,
          stim: { icon: flag, cap: viCountryName(m) },
          opts: shuffle([m, ...opts]),
          answer: m.cca3,
          explain: `${viCountryName(m)} thuộc ${continentName(m)}, ${viRegionName(m.subregion)}.`,
        };

      case 'region':
        return {
          stem: `${viCountryName(m)} nằm ở khu vực nào?`,
          stim: { icon: flag, cap: viCountryName(m) },
          opts: shuffle([m, ...opts]),
          answer: m.cca3,
          explain: `${viCountryName(m)} thuộc ${viRegionName(m.subregion)}.`,
        };

      case 'pop':
      default: {
        const rec = db.wb.pop.get(m.cca3);
        if (!rec) return build('continent');
        return {
          stem: 'Nước nào có dân số đông nhất?',
          stim: null,
          opts: shuffle([m, ...opts]),
          answer: m.cca3,
          explain: `${viCountryName(m)}: ${nf.format(Math.round(rec.v))} người (${rec.y}).`,
        };
      }
    }
  }

  function updateScore() {
    el.score.innerHTML =
      '<svg viewBox="0 0 24 24" aria-hidden="true">'
      + '<path d="M12 2l2.9 6.3 6.6.9-4.8 4.7 1.2 6.6L12 17.4 6.1 20.5l1.2-6.6L2.5 9.2l6.6-.9z"/>'
      + `</svg><span>${correct}/${total}</span><span class="sep">·</span>`
      + `<span>🔥 ${streak}</span>`;
  }

  function next() {
    answered = false;
    el.msg.textContent = '';
    el.msg.className = 'qmsg';
    el.done.hidden = true;
    el.opts.hidden = false;
    el.stage.hidden = false;
    el.next.disabled = true;
    el.next.textContent = total >= 9 ? 'Xem kết quả' : 'Câu sau';
    q = build(pick(TYPES));
    total++;

    el.stem.textContent = q.stem;
    if (q.stim) {
      el.stim.hidden = false;
      el.stimIcon.textContent = q.stim.icon;
      el.stimCap.textContent = q.stim.cap || '';
    } else {
      el.stim.hidden = true;
    }

    el.opts.innerHTML = q.opts.map(m =>
      `<button class="opt-b" data-iso="${m.cca3}">`
      + `<span class="em">${m.flag || flagEmoji(m.cca2)}</span>`
      + `<span class="t">${escapeHtml(viCountryName(m))}</span></button>`).join('');
    el.opts.querySelectorAll('.opt-b').forEach(b => { b.onclick = () => answer(b); });
    updateScore();
  }

  function answer(btn) {
    if (answered) return;
    answered = true;
    const ok = btn.dataset.iso === q.answer;
    const m = db.metaBy3.get(q.answer);

    el.opts.querySelectorAll('.opt-b').forEach(b => {
      b.disabled = true;
      if (b.dataset.iso === q.answer) b.classList.add('ok');
      else if (b === btn) b.classList.add('no');
    });

    if (ok) {
      correct++; streak++;
      el.msg.className = 'qmsg ok';
      el.msg.textContent = `${pick(PRAISE)} ${q.explain}`;
    } else {
      streak = 0;
      el.msg.className = 'qmsg no';
      el.msg.textContent = `${pick(MISS)} Đáp án là ${viCountryName(m)}. ${q.explain}`;
    }
    updateScore();
    el.next.disabled = false;
    // Bay tới nước đúng để trẻ vừa nghe vừa nhìn địa hình.
    if (m) onFly?.(m.cca3);
  }

  function finish() {
    el.stage.hidden = true;
    el.opts.hidden = true;
    el.done.hidden = false;
    el.msg.textContent = '';
    el.next.textContent = 'Chơi lại';
    const pct = total ? Math.round((correct / total) * 100) : 0;
    const face = pct >= 90 ? '🏆' : pct >= 70 ? '🎉' : pct >= 50 ? '👍' : '💪';
    const word = pct >= 90 ? 'Xuất sắc! Bạn nắm rất chắc.'
      : pct >= 70 ? 'Giỏi lắm! Chơi thêm để nhớ kỹ hơn.'
      : pct >= 50 ? 'Khá rồi! Thử lại để học nhanh hơn.'
      : 'Cứ luyện tập, sẽ nhớ ngay thôi.';
    el.done.innerHTML =
      `<div class="em">${face}</div><h4>Xong rồi!</h4>`
      + `<div class="bigScore">${correct}<small>/${total}</small></div>`
      + `<p>${word}</p>`;
    el.next.disabled = false;
  }

  function show() {
    open = true;
    total = 0; correct = 0; streak = 0;
    el.root.classList.add('show');
    el.root.setAttribute('aria-hidden', 'false');
    next();
  }

  function hide() {
    open = false;
    el.root.classList.remove('show');
    el.root.setAttribute('aria-hidden', 'true');
  }

  el.next.onclick = () => {
    if (el.done.hidden === false && el.stage.hidden) { show(); return; }
    if (total >= 10) finish(); else next();
  };

  // Nút đóng ở góc phải (được đánh dấu bằng data-close trong index.html).
  el.root.querySelector('[data-close]')?.addEventListener('click', hide);

  addEventListener('keydown', (e) => {
    if (!open) return;
    if (e.key === 'Escape') { hide(); return; }
    // Phím 1–4 chọn đáp án; Space/Enter sang câu sau.
    const n = '1234'.indexOf(e.key);
    if (n >= 0 && !answered) {
      const b = el.opts.querySelectorAll('.opt-b')[n];
      if (b) { b.click(); e.preventDefault(); }
    } else if ((e.key === ' ' || e.key === 'Enter') && answered && !el.next.disabled) {
      el.next.click(); e.preventDefault();
    }
  });

  return { show, hide, get isOpen() { return open; }, toggle() { open ? hide() : show(); } };
}
