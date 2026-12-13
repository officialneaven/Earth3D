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

  // Motion values live in the shared CSS token sheet.
  const tokens = getComputedStyle(document.documentElement);
  const tokenNumber = (name) => Number.parseFloat(tokens.getPropertyValue(name));
  const zero = tokenNumber('--primitive-number-0');
  const centerDivisor = tokenNumber('--primitive-number-2');
  const rangeX = tokenNumber('--parallax-range-x');
  const rangeY = tokenNumber('--parallax-range-y');
  const easing = tokenNumber('--parallax-ease');
  const nebulaFactor = tokenNumber('--parallax-nebula');
  let rafId = null;
  let targetX = zero, targetY = zero;
  let currentX = zero, currentY = zero;

  function onPointerMove(e) {
    const rect = cosmos.getBoundingClientRect();
    const cx = rect.left + rect.width / centerDivisor;
    const cy = rect.top + rect.height / centerDivisor;
    targetX = (e.clientX - cx) / rect.width * rangeX;
    targetY = (e.clientY - cy) / rect.height * rangeY;
  }

  function animateParallax() {
    currentX += (targetX - currentX) * easing;
    currentY += (targetY - currentY) * easing;
    const stars = cosmos.querySelector('.stars');
    const nebula = cosmos.querySelector('.nebula');
    if (stars) stars.style.transform = `translate(${currentX}px, ${currentY}px)`;
    if (nebula) nebula.style.transform = `translate(${currentX * nebulaFactor}px, ${currentY * nebulaFactor}px)`;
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
  document.body.appendChild(ring);
  // Let the CSS animation own its duration so the timing has a single source.
  ring.addEventListener('animationend', () => ring.remove(), { once: true });
}

/* ============================================================================
   Entrance animations — staggered reveal for UI panels.
   ========================================================================== */

export function staggerEntrance(panels, baseDelay, step) {
  const tokens = getComputedStyle(document.documentElement);
  baseDelay ??= Number.parseFloat(tokens.getPropertyValue('--entrance-delay'));
  step ??= Number.parseFloat(tokens.getPropertyValue('--entrance-step'));
  const hintOffset = Number.parseFloat(tokens.getPropertyValue('--hint-delay-offset'));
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
  if (hint) setTimeout(() => hint.classList.add('fade'), baseDelay - hintOffset);
}

export function hideAllPanels() {
  document.querySelectorAll('.layers, .legend').forEach(p => p.classList.remove('show'));
  document.querySelectorAll('#btnLayers, #btnLegend').forEach(b => b.classList.remove('on'));
}
