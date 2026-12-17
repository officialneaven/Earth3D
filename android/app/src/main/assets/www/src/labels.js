/* ============================================================================
   labels.js — lớp nhãn tên quốc gia nổi trên quả địa cầu.
   Vì sao cần module riêng: đây là nơi tốn nhiều thao tác DOM nhất (mỗi khung
   hình lại đặt vị trí hàng chục thẻ). Ta tối ưu bằng 3 cách:
   1. Cache kích thước thẻ theo ISO — đo 1 lần, không đo lại mỗi khung hình.
   2. Ô va chạm dùng kích thước THẬT của thẻ, không dùng hằng số ước lượng.
   3. Chỉ cập nhật style khi vị trí thực sự thay đổi, tránh reflow vô ích.
   ========================================================================== */
import { viCountryName, db, flagHtml } from './data.js';

import { habitats } from './wildlife.js';

export function createLabels({ host, globe }) {
  const nodes = new Map();      // iso3 -> element
  const widthCache = new Map(); // iso3 -> width
  const ordered = [...db.metaBy3.values()].filter(m=>m.latlng?.length).sort((a,b)=>b.area-a.area);
  const visible = new Set();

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
    for(const el of visible) el.style.display='none';
    visible.clear();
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
    if (globe.state.geo && !globe.iso) {
      const p = globe.project(0, -18, globe.labelRadius(false) + 0.002);
      if (p) {
        equatorTag.style.display="flex";
        const r = {width:96,height:24};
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
    if(globe.state.scenery && globe.iso && !habitats[globe.iso])return;
    if(globe.state.scenery) {
      for(const [,lat,lon] of Object.values(habitats)){
        const p=globe.project(lat,lon,1.023);
        if(!p)continue;
        const extent=Math.min(96,innerHeight*.075/(dist-1));
        occupied.push({x1:p.x-extent*.67,x2:p.x+extent*.67,y1:p.y-extent,y2:p.y+extent*.25});
      }
    }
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
      const h = 28;
      const cy = p.y - (sel ? 62 : 0);
      const x1 = p.x - w / 2, x2 = p.x + w / 2;
      const y1 = cy - h / 2, y2 = cy + h / 2;
      const pad = sel ? 8 : 5;
      if (!fits(x1, y1, x2, y2, pad)) { d.style.display = 'none'; return false; }
      claim(x1, y1, x2, y2);
      d.style.display = 'flex';

      d.classList.toggle('sel', !!sel);
      place(d, p.x, cy);
      return true;
    }

    const selIso = globe.iso;
    if (selIso && db.metaBy3.has(selIso)) {
      show(db.metaBy3.get(selIso),true);
      return;
    }

    let shown = 0;
    for (const m of ordered) {
      if(m.area < minArea)continue;
      if (shown >= Math.min(baseCap,innerHeight<500?4:dist>3?7:12)) break;
      if (show(m, false)) shown++;
    }
  }

  /** Chỉ ghi style khi vị trí thực sự đổi — tránh reflow vô ích. */
  function place(el, x, y) {
    visible.add(el);
    const key = (x | 0) + '|' + (y | 0);
    if (el._pk === key) return;
    el._pk = key;
    el.style.transform = 'translate('+Math.round(x)+'px,'+Math.round(y)+'px) translate(-50%,-50%)';
  }

  function clear() {
    hideAll();
    equatorTag.style.display="none";
  }

  return { update, clear };
}
