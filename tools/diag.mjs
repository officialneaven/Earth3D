/* Chẩn đoán nhanh: in ra mọi request lỗi + exception để tìm nguyên nhân app
   không khởi động. Chạy: node tools/diag.mjs                                */
import puppeteer from 'puppeteer-core';

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const URL = process.env.URL || 'http://localhost:8899/index.html';

const browser = await puppeteer.launch({
  executablePath: EDGE,
  headless: 'new',
  args: ['--no-sandbox', '--disable-dev-shm-usage', '--use-gl=swiftshader',
    '--enable-unsafe-swiftshader', '--window-size=1400,900'],
  defaultViewport: { width: 1400, height: 900 },
});
const page = await browser.newPage();

page.on('console', m => console.log(`[${m.type()}]`, m.text()));
page.on('pageerror', e => console.log('[PAGEERROR]', e?.stack || e?.message || e));
page.on('requestfailed', r => console.log('[REQFAIL]', r.url(), r.failure()?.errorText));
page.on('response', r => { if (r.status() >= 400) console.log('[HTTP', r.status(), ']', r.url()); });

await page.goto(URL, { waitUntil: 'domcontentloaded', timeout: 60000 });
await new Promise(r => setTimeout(r, Number(process.env.WAIT || 20000)));

// Báo trạng thái DOM sau khi chờ.
const s = await page.evaluate(() => ({
  hasCanvas: !!document.querySelector('#stage canvas'),
  loadingHidden: document.getElementById('loading')?.hidden,
  loadingText: document.getElementById('loading')?.querySelector('b')?.textContent,
  errorShown: !document.getElementById('error')?.hidden,
  errorMsg: document.getElementById('errorMsg')?.textContent,
  topojson: typeof window.topojson,
  labels: document.querySelectorAll('#labels .lbl').length,
}));
console.log('STATE', JSON.stringify(s, null, 2));

await browser.close();