/* ============================================================================
   labels.js — lớp nhãn tên quốc gia nổi trên quả địa cầu.
   Vì sao cần module riêng: đây là nơi tốn nhiều thao tác DOM nhất (mỗi khung
   hình lại đặt vị trí hàng chục thẻ). Ta tối ưu bằng 3 cách:
   1. Cache kích thước thẻ theo ISO — đo 1 lần, không đo lại mỗi khung hình.
   2. Ô va chạm dùng kích thước THẬT của thẻ, không dùng hằng số ước lượng.
   3. Chỉ cập nhật style khi vị trí thực sự thay đổi, tránh reflow vô ích.
   ========================================================================== */
import { viCountryName, db, flagHtml } from './data.js';

const LABEL_POLICY = Object.freeze({
  cacheWidthFallback: 120, landscapeSafe: { top: 74, bottom: 96 }, portraitSafe: { top: 136, bottom: 128 },
  sideSafe: 8, geoAnchor: { latitude: 0, longitude: -18, radiusOffset: 0.002 },
  geoSizeFallback: { width: 60, height: 20 }, minAreaByDistance: [[3.35, 420000], [2.85, 170000], [2.30, 55000]], minAreaFallback: 12000,
  maxLabels: { landscape: [[2.9, 14], [2.35, 20]], landscapeFallback: 28, portrait: [[2.9, 12], [2.35, 18]], portraitFallback: 26 },
  labelHeightFallback: 34, selectedLift: 54, selectedPadding: 8, regularPadding: 5, borderlessArea: 1500,
});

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
    w = d.offsetWidth || LABEL_POLICY.cacheWidthFallback;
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
      top: landscape ? LABEL_POLICY.landscapeSafe.top : LABEL_POLICY.portraitSafe.top,
      bottom: landscape ? LABEL_POLICY.landscapeSafe.bottom : LABEL_POLICY.portraitSafe.bottom,
      side: LABEL_POLICY.sideSafe,
    };

    // Thẻ "0° xích đạo" cũng phải nằm trong vùng an toàn, nếu không sẽ
    // tràn ra ngoài mép phải trên màn hẹp (đã thấy trên iPhone 13).
    if (globe.state.geo && equatorTag.style.display !== 'none') {
      const p = globe.project(LABEL_POLICY.geoAnchor.latitude, LABEL_POLICY.geoAnchor.longitude, globe.labelRadius(false) + LABEL_POLICY.geoAnchor.radiusOffset);
      if (p) {
        const r = equatorTag.getBoundingClientRect();
        const w = r.width || LABEL_POLICY.geoSizeFallback.width, h = r.height || LABEL_POLICY.geoSizeFallback.height;
        const cx = Math.min(Math.max(p.x, safe.side + w / 2), innerWidth - safe.side - w / 2);
        const cy = Math.min(Math.max(p.y, safe.top + h / 2), innerHeight - safe.bottom - h / 2);
        place(equatorTag, cx, cy);
      } else equatorTag.style.display = 'none';
    } else equatorTag.style.display = 'none';

    if (!globe.state.labels || !db.metaBy3.size) return;

    const dist = globe.cameraDistance();
    // Ngưỡng diện tích + số nhãn tối đa theo khoảng cách: xa thì hiện ít nhãn.
    const minArea = dist > LABEL_POLICY.minAreaByDistance[0][0] ? LABEL_POLICY.minAreaByDistance[0][1]
      : dist > LABEL_POLICY.minAreaByDistance[1][0] ? LABEL_POLICY.minAreaByDistance[1][1]
        : dist > LABEL_POLICY.minAreaByDistance[2][0] ? LABEL_POLICY.minAreaByDistance[2][1]
          : LABEL_POLICY.minAreaFallback;
    const capPolicy = landscape ? LABEL_POLICY.maxLabels.landscape : LABEL_POLICY.maxLabels.portrait;
    const capFallback = landscape ? LABEL_POLICY.maxLabels.landscapeFallback : LABEL_POLICY.maxLabels.portraitFallback;
    const baseCap = dist > capPolicy[0][0] ? capPolicy[0][1]
      : dist > capPolicy[1][0] ? capPolicy[1][1] : capFallback;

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
      const h = d.offsetHeight || LABEL_POLICY.labelHeightFallback;
      const cy = p.y - (sel ? LABEL_POLICY.selectedLift : 0);
      const x1 = p.x - w / 2, x2 = p.x + w / 2;
      const y1 = cy - h / 2, y2 = cy + h / 2;
      const pad = sel ? LABEL_POLICY.selectedPadding : LABEL_POLICY.regularPadding;
      if (!fits(x1, y1, x2, y2, pad)) { d.style.display = 'none'; return false; }
      claim(x1, y1, x2, y2);
      d.style.display = 'flex';
      d.style.setProperty('--label-lead', sel ? 'var(--label-length)' : 'var(--primitive-number-0)');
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
          d.style.setProperty('--label-lead', 'var(--label-length)');
          place(d, p.x, p.y - LABEL_POLICY.selectedLift);
        }
      }
      return;
    }

    const arr = [...db.metaBy3.values()]
      .filter(m => m.latlng?.length && (m.area >= minArea
        || ((m.borders || []).length === 0 && m.area > LABEL_POLICY.borderlessArea)))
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