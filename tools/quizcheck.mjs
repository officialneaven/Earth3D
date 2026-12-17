/* Kiểm tra riêng chế độ hỏi đáp: bấm nút rồi báo cáo vị trí/kích thước
   và chụp ảnh. Chạy: node tools/quizcheck.mjs                                */
import { mkdirSync } from 'node:fs';
import { launchBrowser } from './browser.mjs';

const URL = process.env.URL || 'http://localhost:8899/index.html';

const browser = await launchBrowser({
  headless: 'new',
  args: ['--no-sandbox', '--disable-dev-shm-usage', '--use-gl=swiftshader',
    '--enable-unsafe-swiftshader', '--window-size=2176,1080'],
  defaultViewport: { width: 2176, height: 1080, deviceScaleFactor: 1 },
});
const page = await browser.newPage();
page.on('pageerror', e => console.log('[pageerror]', e.message));
page.on('console', m => { if (m.type() === 'error') console.log('[err]', m.text()); });

await page.goto(URL, { waitUntil: 'domcontentloaded', timeout: 60000 });
await page.waitForFunction(() => document.getElementById('loading')?.hidden, { timeout: 90000 });
await new Promise(r => setTimeout(r, 1200));

await page.click('#btnQuiz');
await page.waitForSelector('.gameMode[data-game="flag"]',{visible:true});
await page.click('.gameMode[data-game="flag"]');
await new Promise(r => setTimeout(r, 1200));

const info = await page.evaluate(() => {
  const q = document.getElementById('quiz');
  const r = q.getBoundingClientRect();
  const s = getComputedStyle(q);
  const kids = [...q.children].map(c => {
    const kr = c.getBoundingClientRect();
    return `${c.tagName}.${c.className || ''} ${Math.round(kr.width)}x${Math.round(kr.height)}`;
  });
  // Đi ngược lên gốc cây, in mỗi tổ tiên và trạng thái hiển thị của nó.
  const chain = [];
  let n = q;
  while (n && n.nodeType === 1) {
    const cs = getComputedStyle(n);
    const nr = n.getBoundingClientRect();
    chain.push(`${n.tagName}#${n.id || ''}.${(n.className || '').toString().split(' ')[0]} `
      + `disp=${cs.display} vis=${cs.visibility} pos=${cs.position} `
      + `size=${Math.round(nr.width)}x${Math.round(nr.height)}`);
    n = n.parentElement;
  }
  return {
    rect: { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) },
    position: s.position, width: s.width, left: s.left, top: s.top,
    transform: s.transform, cls: q.className, kids, chain,
    stem: q.querySelector('[data-q="stem"]')?.textContent,
    opts: q.querySelectorAll('.opt-b').length,
  };
});
console.log(JSON.stringify(info, null, 2));

// Bấm đáp án đầu tiên để kiểm tra phần chấm điểm
await page.click('.opt-b').catch(e => console.log('click opt fail', e.message));
await new Promise(r => setTimeout(r, 1000));
const after = await page.evaluate(() => ({
  msg: document.querySelector('[data-q="msg"]')?.textContent,
  msgClass: document.querySelector('[data-q="msg"]')?.className,
  score: document.querySelector('[data-q="score"]')?.textContent.trim(),
  nextDisabled: document.querySelector('[data-q="next"]')?.disabled,
}));
console.log('AFTER ANSWER', JSON.stringify(after, null, 2));

mkdirSync('.shots', { recursive: true });
await page.screenshot({ path: '.shots/quiz.png' });
await browser.close();
