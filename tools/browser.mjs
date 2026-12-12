/* Portable Puppeteer launcher for local browser-driven checks.
   Set BROWSER_PATH when the browser executable is not available on PATH. */
import { spawnSync } from 'node:child_process';
import puppeteer from 'puppeteer-core';

function findBrowser() {
  if (process.env.BROWSER_PATH) return process.env.BROWSER_PATH;

  const candidates = process.platform === 'win32'
    ? ['msedge', 'chrome', 'chromium']
    : ['chromium', 'chromium-browser', 'google-chrome', 'google-chrome-stable', 'msedge', 'chrome'];
  const locator = process.platform === 'win32' ? 'where.exe' : 'which';

  for (const candidate of candidates) {
    const result = spawnSync(locator, [candidate], { encoding: 'utf8', windowsHide: true });
    if (result.status === 0) {
      const executable = result.stdout.split(/\r?\n/).map(line => line.trim()).find(Boolean);
      if (executable) return executable;
    }
  }

  throw new Error('Không tìm thấy Chrome/Chromium/Edge. Đặt BROWSER_PATH tới trình duyệt để chạy kiểm thử Puppeteer.');
}

export function launchBrowser(options = {}) {
  return puppeteer.launch({
    ...options,
    executablePath: options.executablePath || findBrowser(),
  });
}
