/* Dò lỗi giao diện: in computed style của các phần tử chính + liệt kê vật
   thể trong scene để tìm "vòng tròn tối" lạ. Chạy: node tools/probe.mjs */
import puppeteer from 'puppeteer-core';

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const URL = process.env.URL || 'http://localhost:8899/index.html';

const browser = await puppeteer.launch({
  executablePath: EDGE, headless: 'new',
  args: ['--no-sandbox', '--disable-dev-shm-usage', '--use-gl=swiftshader',
    '--enable-unsafe-swiftshader', '--window-size=2176,1080'],
  defaultViewport: { width: 2176, height: 1080, deviceScaleFactor: 1 },
});
const page = await browser.newPage();
page.on('console', m => { if (m.type() === 'error') console.log('[err]', m.text()); });
page.on('pageerror', e => console.log('[pageerror]', e.message));

await page.goto(URL, { waitUntil: 'domcontentloaded', timeout: 60000 });
await page.waitForFunction(() => document.getElementById('loading')?.hidden, { timeout: 90000 })
  .catch(() => console.log('WARN: loading chưa ẩn'));
await new Promise(r => setTimeout(r, 2500));

const out = await page.evaluate(() => {
  const info = (sel) => {
    const e = document.querySelector(sel);
    if (!e) return { sel, missing: true };
    const r = e.getBoundingClientRect();
    const s = getComputedStyle(e);
    return {
      sel, rect: { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) },
      display: s.display, visibility: s.visibility, opacity: s.opacity,
      zIndex: s.zIndex, position: s.position, transform: s.transform.slice(0, 60),
      bg: s.backgroundColor, cls: e.className,
    };
  };
  return {
    sheetsLoaded: [...document.styleSheets].map(s => {
      try { return `${(s.href || 'inline').split('/').pop()}:${s.cssRules.length}`; }
      catch { return `${(s.href || 'inline').split('/').pop()}:BLOCKED`; }
    }),
    vars: {
      bg: getComputedStyle(document.body).getPropertyValue('--bg').trim(),
      tap: getComputedStyle(document.body).getPropertyValue('--tap').trim(),
      sab: getComputedStyle(document.body).getPropertyValue('--sab').trim(),
      sar: getComputedStyle(document.body).getPropertyValue('--sar').trim(),
    },
    bodyBg: getComputedStyle(document.body).background.slice(0, 60),
    els: ['#dock', '#searchWrap', '#search', '#labels', '#stage', '#loading', '#hint', '#card'].map(info),
    // Tìm phần tử nào phủ lên giữa màn hình
    elementAtCenter: (() => {
      const e = document.elementFromPoint(innerWidth / 2, innerHeight / 2);
      return e ? `${e.tagName}#${e.id}.${e.className}` : null;
    })(),
  };
});
console.log(JSON.stringify(out, null, 2));

await page.screenshot({ path: '.shots/probe.png' });
await browser.close();