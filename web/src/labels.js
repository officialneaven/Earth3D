/* ============================================================================
   labels.js — lớp nhãn tên quốc gia nổi trên quả địa cầu.
   Vì sao cần module riêng: đây là nơi tốn nhiều thao tác DOM nhất (mỗi khung
   hình lại đặt vị trí hàng chục thẻ). Ta tối ưu bằng 3 cách:
   1. Cache kích thước thẻ theo ISO — đo 1 lần, không đo lại mỗi khung hình.
   2. Ô va chạm dùng kích thước THẬT của thẻ, không dùng hằng số ước lượng.
   3. Chỉ cập nhật style khi vị trí thực sự thay đổi, tránh reflow vô ích.
   ========================================================================== */
import { viCountryName, db, flagHtml } from './data.js';

export function createLabels({ host, globe }) {
  const nodes = new Map();      // iso3 -> element
  const widthCache = new Map(); // iso3 -> width
  const lastPos = new Map();   // iso3 -> "x|y" để so sánh nhanh

  const equatorTag = document.createElement('div');
  equatorTag.className = 'geoTag';
  equatorTag.textContent = '0° XÍCH ĐẠO';
  host.appendChild(equatorTag);

  function nodeFor(iso3) {
    let d = nodes.get(iso3);
    if (!d) {
      d = document.createElement('div');
      d.className = 'lbl';
      d.innerHTML = '<span class="f"></span><span class="t"></span><span class="lead"></span>';
      host.appendChild(d);
      nodes.set(iso3, d);
    }
    return d;
  }

  /** Cache độ rộng thật của thẻ (tiếng Việt rộng 80–140px, đo bằng trình duyệt). */
  function widthOf(d, m) {
    let w = widthCache.get(m.cca3);
    if (w) return w;
    d.style.display = 'flex';
    d.querySelector('.f').innerHTML = flagHtml(m.cca2);
    d.querySelector('.t').textContent = viCountryName(m);
    w = d.offsetWidth || 120;
    widthCache.set(m.cca3, w);
    return w;
  }

  function anchorOf(m) {
    // Ưu tiên tâm hình học (nằm thật trong nước) trước tâm hành chính.
    return globe.anchorFor?.(m) || (m.latlng?.length ? { lat: m.latlng[0], lon: m.latlng[1] } : null);
  }

  function hideAll() {
    for (const d of nodes.values()) d.style.display = 'none';
  }

  /**
   * Vẽ nhãn cho khung hình hiện tại.
   * `safe` mô tả vùng UI đang bị chiếm để nhãn không bị thanh công cụ đè lên.
   */
  function update() {
    hideAll();

    // Ngang là tư thế chính trên Find N5: trên/dưới chừa chỗ cho 2 hàng UI.
    const landscape = innerWidth > innerHeight;
    const safe = {
      top: landscape ? 74 : 136,
      bottom: landscape ? 96 : 128,
      side: 8,
    };

    // Thẻ "0° xích đạo" cũng phải nằm trong vùng an toàn, nếu không sẽ
    // tràn ra ngoài mép phải trên màn hẹp (đã thấy trên iPhone 13).
    if (globe.state.geo && equatorTag.style.display !== 'none') {
      const p = globe.project(0, -18, globe.labelRadius(false) + 0.002);
      if (p) {
        const r = equatorTag.getBoundingClientRect();
        const w = r.width || 60, h = r.height || 20;
        const cx = Math.min(Math.max(p.x, safe.side + w / 2), innerWidth - safe.side - w / 2);
        const cy = Math.min(Math.max(p.y, safe.top + h / 2), innerHeight - safe.bottom - h / 2);
        place(equatorTag, cx, cy);
      } else equatorTag.style.display = 'none';
    } else equatorTag.style.display = 'none';

    if (!globe.state.labels || !db.metaBy3.size) return;

    const dist = globe.cameraDistance();
    // Ngưỡng diện tích + số nhãn tối đa theo khoảng cách: xa thì hiện ít nhãn.
    const minArea = dist > 3.35 ? 420000 : dist > 2.85 ? 170000 : dist > 2.30 ? 55000 : 12000;
    const baseCap = landscape ? (dist > 2.9 ? 14 : dist > 2.35 ? 20 : 28)
      : (dist > 2.9 ? 12 : dist > 2.35 ? 18 : 26);

    const occupied = [];
    const fits = (x1, y1, x2, y2, pad) => {
      if (x1 < safe.side || x2 > innerWidth - safe.side) return false;
      if (y1 < safe.top || y2 > innerHeight - safe.bottom) return false;
      for (const u of occupied) {
        if (x1 < u.x2 + pad && x2 > u.x1 - pad && y1 < u.y2 + pad && y2 > u.y1 - pad) return false;
      }
      return true;
    };
    const claim = (x1, y1, x2, y2) => occupied.push({ x1, y1, x2, y2 });

    function show(m, sel) {
      const a = anchorOf(m);
      if (!a) return false;
      const p = globe.project(a.lat, a.lon, globe.labelRadius(sel));
      if (!p) return false;
      const d = nodeFor(m.cca3);
      const w = widthOf(d, m);
      const h = d.offsetHeight || 34;
      const cy = p.y - (sel ? 54 : 0);
      const x1 = p.x - w / 2, x2 = p.x + w / 2;
      const y1 = cy - h / 2, y2 = cy + h / 2;
      const pad = sel ? 8 : 5;
      if (!fits(x1, y1, x2, y2, pad)) { d.style.display = 'none'; return false; }
      claim(x1, y1, x2, y2);
      d.style.display = 'flex';
      d.style.setProperty('--lead', (sel ? 36 : 0) + 'px');
      d.classList.toggle('sel', !!sel);
      place(d, p.x, cy);
      return true;
    }

    const selIso = globe.iso;
    if (selIso && db.metaBy3.has(selIso)) {
      // Nhãn của nước đang chọn luôn được ưu tiên tuyệt đối, kể cả khi chồng.
      const d = nodeFor(selIso);
      const m = db.metaBy3.get(selIso);
      const a = anchorOf(m);
      if (a) {
        const p = globe.project(a.lat, a.lon, globe.labelRadius(true));
        if (p) {
          widthOf(d, m);
          d.style.display = 'flex';
          d.classList.add('sel');
          d.style.setProperty('--lead', '36px');
          place(d, p.x, p.y - 54);
        }
      }
      return;
    }

    const arr = [...db.metaBy3.values()]
      .filter(m => m.latlng?.length && (m.area >= minArea
        || ((m.borders || []).length === 0 && m.area > 1500)))
      .sort((a, b) => b.area - a.area);

    let shown = 0;
    for (const m of arr) {
      if (shown >= baseCap) break;
      if (show(m, false)) shown++;
    }
  }

  /** Chỉ ghi style khi vị trí thực sự đổi — tránh reflow vô ích. */
  function place(el, x, y) {
    const key = (x | 0) + '|' + (y | 0);
    if (el._pk === key) return;
    el._pk = key;
    el.style.left = x + 'px';
    el.style.top = y + 'px';
  }

  function clear() {
    hideAll();
    lastPos.clear();
  }

  return { update, clear };
}