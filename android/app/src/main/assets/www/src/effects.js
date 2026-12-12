/* ============================================================================
   effects.js — Cosmic background effects for Earth3D.
   Tạo nền vũ trụ: sao chớp (twinkling stars), sa mây (nebula drift),
   sao băng (shooting stars). Chạy hoàn toàn bằng CSS animation,
   không ảnh hưởng hiệu năng Three.js.
   ========================================================================== */

export function initCosmicBackground() {
  // Layer #cosmos đã có sẵn trong index.html với các phần tử .stars, .nebula, .shooting-star
  // Chỉ cần đảm bảo nó hiển thị đúng và xử lý reduced motion.
  const cosmos = document.getElementById('cosmos');
  if (!cosmos) return;

  // Respect reduced motion preference
  const prefersReduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (prefersReduced) {
    cosmos.style.display = 'none';
    return;
  }

  // Parallax effect on mouse/touch move — subtle depth
  let rafId = null;
  let targetX = 0, targetY = 0;
  let currentX = 0, currentY = 0;

  function onPointerMove(e) {
    const rect = cosmos.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    targetX = (e.clientX - cx) / rect.width * 30; // max 30px shift
    targetY = (e.clientY - cy) / rect.height * 20;
  }

  function animateParallax() {
    currentX += (targetX - currentX) * 0.05;
    currentY += (targetY - currentY) * 0.05;
    const stars = cosmos.querySelector('.stars');
    const nebula = cosmos.querySelector('.nebula');
    if (stars) stars.style.transform = `translate(${currentX}px, ${currentY}px)`;
    if (nebula) nebula.style.transform = `translate(${currentX * 0.5}px, ${currentY * 0.5}px)`;
    rafId = requestAnimationFrame(animateParallax);
  }

  // Start parallax
  window.addEventListener('pointermove', onPointerMove, { passive: true });
  animateParallax();

  // Cleanup function (nếu cần destroy)
  return {
    destroy() {
      window.removeEventListener('pointermove', onPointerMove);
      cancelAnimationFrame(rafId);
    }
  };
}

/* ============================================================================
   Selection ripple — CSS overlay ring khi chọn quốc gia.
   Được gọi từ ui.js khi globe.select() xảy ra.
   ========================================================================== */

export function showSelectionRing(clientX, clientY) {
  const ring = document.createElement('div');
  ring.className = 'selection-ring';
  ring.style.left = clientX + 'px';
  ring.style.top = clientY + 'px';
  ring.style.width = ring.style.height = '12px';
  ring.style.marginLeft = ring.style.marginTop = '-6px';
  document.body.appendChild(ring);
  // Animation duration matches CSS (1.1s)
  setTimeout(() => ring.remove(), 1100);
}

/* ============================================================================
   Entrance animations — staggered reveal for UI panels.
   ========================================================================== */

export function staggerEntrance(panels, baseDelay = 1200, step = 180) {
  panels.forEach((id, i) => {
    const el = document.getElementById(id);
    if (!el) return;
    const delay = baseDelay + i * step;
    setTimeout(() => {
      // Chỉ fade panel vào. Không tự mở tấm chi tiết khi mới tải app.
      if (id !== 'sheet') el.classList.add('show');
    }, delay);
  });
  // Hint fade in
  const hint = document.getElementById('hint');
  if (hint) setTimeout(() => hint.classList.add('fade'), baseDelay - 200);
}

export function hideAllPanels() {
  document.querySelectorAll('.layers, .legend').forEach(p => p.classList.remove('show'));
  document.querySelectorAll('#btnLayers, #btnLegend').forEach(b => b.classList.remove('on'));
}
