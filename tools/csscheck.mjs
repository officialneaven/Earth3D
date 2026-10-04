/* Liệt kê chính xác các rule mà trình duyệt thực sự parse được, tìm chỗ CSS
   bị đứt. Chạy: node tools/csscheck.mjs                                      */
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
  const sheet = [...document.styleSheets].find(s => (s.href || '').includes('styles'));
  if (!sheet) return { err: 'không thấy stylesheet' };
  const rules = [...sheet.cssRules];
  return {
    count: rules.length,
    last8: rules.slice(-8).map(r => (r.selectorText || r.cssText.slice(0, 60))),
    indexOfDock: rules.findIndex(r => (r.selectorText || '').includes('#dock')),
    // Quy tắc media bao ngoài cũng tính vào cssRules
    types: rules.map(r => r.constructor.name).reduce((a, t) => (a[t] = (a[t] || 0) + 1, a), {}),
  };
});
console.log(JSON.stringify(out, null, 2));
await browser.close();