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
  document.querySelectorAll('#btnLayers, #btnLegend').forEach(b => {
    b.classList.remove('on');
    b.setAttribute('aria-expanded','false');
  });
}
