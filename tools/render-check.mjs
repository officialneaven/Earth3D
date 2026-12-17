// Count actual WebGL submissions rather than idle requestAnimationFrame callbacks.
// Start the local server before running node tools/render-check.mjs.
import assert from 'node:assert/strict';
import { launchBrowser } from './browser.mjs';

const browser = await launchBrowser({ args: ['--enable-unsafe-swiftshader'] });
try {
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(msg.text());
  });
  await page.setViewport({ width: 1080, height: 650, hasTouch: true, deviceScaleFactor: 1 });
  await page.evaluateOnNewDocument(() => {
    Object.defineProperty(navigator, 'hardwareConcurrency', { get: () => 4 });
    Object.defineProperty(navigator, 'maxTouchPoints', { get: () => 5 });
    window.framesGL = [];
    for (const name of ['drawElements', 'drawArrays', 'drawArraysInstanced', 'drawElementsInstanced']) {
      const proto = WebGL2RenderingContext.prototype;
      const original = proto[name];
      proto[name] = function (...args) {
        const time = document.timeline.currentTime;
        if (window.framesGL.at(-1)?.time !== time)
          window.framesGL.push({ time, calls: 0, triangles: 0 });
        const frame = window.framesGL.at(-1);
        frame.calls++;
        if (args[0] === this.TRIANGLES) {
          const count = args[name.includes('Elements') ? 1 : 2];
          frame.triangles += (count * (name.includes('Instanced') ? args.at(-1) : 1)) / 3;
        }
        return original.apply(this, args);
      };
    }
  });
  await page.goto(process.env.URL || 'http://127.0.0.1:8899');
  await page.waitForSelector('#loading', { hidden: true });
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  await wait(900);
  await page.evaluate(() => (window.framesGL = []));
  await wait(3500);
  const stats = await page.evaluate(() => {
    const last = window.framesGL.at(-1);
    if (!last) return null;
    return {
      fps: (1000 * (window.framesGL.length - 1)) / (last.time - window.framesGL[0].time),
      drawCalls: last.calls,
      triangles: last.triangles,
      bufferWidth: document.querySelector('canvas').width,
    };
  });
  assert(stats?.drawCalls > 0 && stats.fps > 0, 'No WebGL2 frames');
  console.log(stats);
  await page.click('#btnCountries');
  await page.evaluate(() => document.querySelector('.countryRow[data-iso="VNM"]').click());
  await wait(1150);
  await page.mouse.move(540, 325);
  await page.mouse.wheel({ deltaY: -500 });
  await wait(400);
  // Zooming around the center must leave the selected country under the cursor.
  await page.mouse.click(540, 325);
  assert.equal(await page.$eval('#card', (e) => e.classList.contains('show')), false);
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
