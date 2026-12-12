import { launchBrowser } from './browser.mjs';

const URL = process.env.URL || 'https://officialneaven.github.io/Earth3D/';
const errors = [];
const warnings = [];
const consoleMessages = [];
const failedRequests = [];
const badResponses = [];

const browser = await launchBrowser({
  headless: 'new',
  args: [
    '--no-sandbox',
    '--disable-dev-shm-usage',
    '--use-gl=swiftshader',
    '--enable-unsafe-swiftshader',
  ],
});

try {
  const page = await browser.newPage();
  page.on('console', (message) => {
    const line = `[console.${message.type()}] ${message.text()}`;
    consoleMessages.push(line);
    console.log(line);
    if (message.type() === 'error') errors.push(line);
    if (message.type() === 'warning' || message.type() === 'warn') warnings.push(line);
  });
  page.on('pageerror', (error) => {
    const line = `[pageerror] ${error.stack || error.message}`;
    errors.push(line);
    consoleMessages.push(line);
  });
  page.on('requestfailed', (request) => {
    failedRequests.push(`${request.url()} (${request.failure()?.errorText || 'request failed'})`);
  });
  page.on('response', (response) => {
    if (response.status() >= 400) badResponses.push(`${response.status()} ${response.url()}`);
  });

  const response = await page.goto(URL, { waitUntil: 'domcontentloaded', timeout: 90000 });
  await page.waitForFunction(() => {
    const loading = document.getElementById('loading');
    const error = document.getElementById('error');
    return loading?.hidden || (error && !error.hidden);
  }, { timeout: 120000 });
  await new Promise((resolve) => setTimeout(resolve, 1500));

  const state = await page.evaluate(() => ({
    url: location.href,
    title: document.title,
    loadingHidden: document.getElementById('loading')?.hidden ?? false,
    errorVisible: !(document.getElementById('error')?.hidden ?? true),
    errorText: document.getElementById('errorMsg')?.textContent || '',
    canvasCount: document.querySelectorAll('#stage canvas').length,
    glbRequests: performance.getEntriesByType('resource')
      .filter((entry) => entry.name.endsWith('/src/earth-cartoon.glb'))
      .map((entry) => ({ name: entry.name, bytes: entry.transferSize })),
  }));

  if (!state.glbRequests.length) errors.push('GLB request missing from browser resource timing.');
  const result = {
    status: response?.status() ?? null,
    state,
    console: consoleMessages.slice(-40),
    errors,
    warnings,
    failedRequests,
    badResponses,
  };
  const snapshot = JSON.stringify(result);
  console.log('CONSOLE CHECK RESULT', JSON.stringify(result, null, 2));
  // Preserve a compact browser-console record in a GitHub Actions annotation,
  // which remains readable through the GitHub API even when runner logs cannot be downloaded.
  const annotation = snapshot.replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');
  console.log(`::notice title=Browser console snapshot::${annotation}`);

  if (response?.status() >= 400 || state.errorVisible || !state.loadingHidden || !state.canvasCount
      || !state.glbRequests.length || errors.length || failedRequests.length || badResponses.length
      || warnings.some((line) => line.includes('scenery'))) {
    process.exitCode = 1;
  }
} finally {
  await browser.close();
}
