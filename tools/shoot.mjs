/* Kiểm thử tự động: mô phỏng OPPO Find N5 ở tư thế ngang, bắt lỗi console,
   kiểm tra app đã dựng xong, rồi chụp ảnh các trạng thái chính.
   Chạy: node tools/shoot.mjs                                                    */
import { launchBrowser } from './browser.mjs';
import { mkdirSync } from 'node:fs';

const URL = process.env.URL || 'http://localhost:8899/index.html';
const OUT = '.shots';

// Find N5 nội đẩy ~2248x2480; ở tư thế ngang phần hiển thị rộng khoảng 2176px.
const W = Number(process.env.W || 2176);
const H = Number(process.env.H || 1080);
const DPR = Number(process.env.DPR || 2);

mkdirSync(OUT, { recursive: true });

const sleep = (ms) => new Promise(r => setTimeout(r, ms));

const browser = await launchBrowser({
  headless: 'new',
  args: [
    '--no-sandbox', '--disable-dev-shm-usage',
    '--use-gl=swiftshader', '--enable-unsafe-swiftshader',
    `--window-size=${W},${H}`,
    '--hide-scrollbars', '--force-device-scale-factor=' + DPR,
  ],
  defaultViewport: { width: W, height: H, deviceScaleFactor: DPR, isMobile: true, hasTouch: true },
});

const page = await browser.newPage();
const errors = [], warns = [], logs = [];
page.on('console', m => {
  const t = m.type(), x = `[${t}] ${m.text()}`;
  if (t === 'error') errors.push(x);
  else if (t === 'warning') warns.push(x);
  else logs.push(x);
});
page.on('pageerror', e => errors.push('[pageerror] ' + (e?.message || e)));
page.on('requestfailed', r => errors.push('[404/net] ' + r.url() + ' ' + (r.failure()?.errorText || '')));

const t0 = Date.now();
await page.goto(URL, { waitUntil: 'domcontentloaded', timeout: 60000 });

// Chờ app báo sẵn sàng qua console.info hoặc tới khi lớp hết loading.
let ready = false;
try {
  await page.waitForFunction(() => {
    const l = document.getElementById('loading');
    return l && l.hidden;
  }, { timeout: 90000 });
  ready = true;
} catch { /* ghi nhận ở dưới */ }
const bootMs = Date.now() - t0;

const shot = async (name) => {
  await sleep(700);
  await page.screenshot({ path: `${OUT}/${name}.png` });
};

// Cho thêm thời gian vài khung hình để dựng nhãn và camera ổn định.
await sleep(1500);
await shot('01-globe');

const diag = await page.evaluate(() => {
  const cv = document.querySelector('#stage canvas');
  return {
    canvas: cv ? { w: cv.width, h: cv.height, cw: cv.clientWidth, ch: cv.clientHeight } : null,
    labels: document.querySelectorAll('#labels .lbl').length,
    labelsVisible: [...document.querySelectorAll('#labels .lbl')]
      .filter(d => d.style.display !== 'none').length,
    legend: document.getElementById('lgList')?.children.length ?? 0,
    dockBtns: document.querySelectorAll('#dock .kidBtn').length,
    overflowX: document.documentElement.scrollWidth > innerWidth,
  };
});

/* ---- tương tác: chọn nước, tìm kiếm, quiz ---- */
let steps = {};
try {
  await page.click('#btnRandom');
  await sleep(1600);
  await shot('02-country');
  steps.cardShown = await page.$eval('#card', e => e.classList.contains('show'));
  steps.cardName = await page.$eval('#cName', e => e.textContent);

  await page.click('#btnCardClose');
  await sleep(300);
  steps.cardCleared = await page.$eval('#card', e => !e.classList.contains('show'));
  steps.detailPanelRemoved = await page.evaluate(() => !document.querySelector('#sheet, .tabs'));

  await page.click('#btnCountries');
  await page.waitForFunction(() => document.querySelectorAll('.countryAudio').length > 200, { timeout: 15000 });
  steps.countryAudioButtons = await page.$$eval('.countryAudio', buttons => buttons.length);
  await page.click('.countryRow');
  await sleep(500);
  steps.listSelectionShown = await page.$eval('#card', e => e.classList.contains('show'));
  await page.click('#btnCountries');
  await page.click('.countryRow.active');
  await sleep(500);
  steps.activeCountryToggledOff = await page.$eval('#card', e => !e.classList.contains('show'));
  await shot('03-country-toggle');

  await page.click('#btnQuiz');
  await page.waitForSelector('.gameMode[data-game="flag"]',{visible:true});
  await page.click('.gameMode[data-game="flag"]');
  await sleep(600);
  await shot('04-quiz');
  steps.quizOpen = await page.$eval('#quiz', e => e.classList.contains('show'));
  steps.quizOpts = await page.$$eval('#quiz .opt-b', n => n.length);
  steps.quizStem = await page.$eval('#quiz .qstem', e => e.textContent);

  await page.click('#quiz [data-close]');
  await sleep(300);

  await page.click('#search');
  await page.type('#search', 'viet', { delay: 40 });
  await sleep(600);
  await shot('05-search');
  steps.searchRows = await page.$$eval('#results .res', n => n.length);
  steps.searchFirst = steps.searchRows ? await page.$eval('#results .res .nm', e => e.textContent) : null;
} catch (e) {
  steps.error = e.message;
}

/* ---- chế độ không gian ---- */
try {
  await page.click('#btnSpace');
  await sleep(900);
  await shot('06-space');
} catch { }

/* ---- tư thế dọc để kiểm tra responsive ---- */
try {
  await page.setViewport({ width: 1080, height: 2176, deviceScaleFactor: DPR, isMobile: true, hasTouch: true });
  await sleep(1200);
  await shot('07-portrait');
} catch { }

/* ---- đo hiệu năng khung hình ---- */
const perf = await page.evaluate(() => new Promise(res => {
  let n = 0; const t0 = performance.now();
  const tick = () => { if (++n < 90) requestAnimationFrame(tick); else res(90 / ((performance.now() - t0) / 1000)); };
  requestAnimationFrame(tick);
}));

console.log(JSON.stringify({
  ready, bootMs, diag, steps, fps: Math.round(perf),
  errors, warns: warns.slice(0, 8), logs: logs.slice(0, 8),
}, null, 2));

await browser.close();
process.exit(errors.length ? 1 : 0);
