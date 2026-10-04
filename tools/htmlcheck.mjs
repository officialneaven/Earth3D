/* Kiểm tra cấu trúc HTML: các phần tử UI có nằm đúng chỗ không, và có
   phần tử nào bị lồng nhầm vào nhau không. Chạy: node tools/htmlcheck.mjs   */
import puppeteer from 'puppeteer-core';

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const URL = process.env.URL || 'http://localhost:8899/index.html';

const browser = await puppeteer.launch({
  executablePath: EDGE, headless: 'new',
  args: ['--no-sandbox', '--disable-dev-shm-usage'],
});
const page = await browser.newPage();
await page.goto(URL, { waitUntil: 'domcontentloaded', timeout: 60000 });

const out = await page.evaluate(() => {
  // Phần tử nào phải là con trực tiếp của <body>
  const MUST_BE_BODY_CHILD = ['stage', 'labels', 'geoTags', 'dock', 'searchWrap',
    'card', 'layers', 'legend', 'hint', 'sheet', 'quiz', 'loading', 'error'];
  const misnested = MUST_BE_BODY_CHILD.filter(id => {
    const e = document.getElementById(id);
    return !e || e.parentElement !== document.body;
  });

  // Đếm thẻ mở/đóng cho các thẻ quan trọng
  const count = (sel) => document.querySelectorAll(sel).length;
  return {
    misnested,
    counts: {
      bodyDirect: [...document.body.children].map(e => (e.id || e.tagName) + (e.className ? '.' + String(e.className).split(' ')[0] : '')),
      quiz: count('#quiz'),
      sheet: count('#sheet'),
      panels: count('.panel'),
      panelActive: count('.panel.active'),
      qstage: count('.qstage'),
      tabs: count('.tab'),
      sw: count('.sw'),
    },
    // Kiểm tra id trùng nhau
    dupIds: (() => {
      const seen = {}, dup = [];
      for (const e of document.querySelectorAll('[id]')) {
        if (seen[e.id]) dup.push(e.id); else seen[e.id] = 1;
      }
      return dup;
    })(),
  };
});
console.log(JSON.stringify(out, null, 2));
await browser.close();