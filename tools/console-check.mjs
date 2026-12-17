import { launchBrowser } from './browser.mjs';

const URL = process.env.URL || 'https://officialneaven.github.io/Earth3D/';
const errors = [];
const warnings = [];
const consoleMessages = [];
const failedRequests = [];
const badResponses = [];
const transientFlagFailures = new Set();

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
  await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 1 });
  page.on('console', (message) => {
    const line = `[console.${message.type()}] ${message.text()}`;
    consoleMessages.push(line);
    console.log(line);
    if (message.type() === 'error') {
      if (line.includes('status of 503') && transientFlagFailures.size) warnings.push(`${line} (transient flag asset response)`);
      else errors.push(line);
    }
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
    if (response.status() >= 400) {
      const url = response.url();
      if (response.status() === 503 && new URL(url).pathname.includes('/flags/')) {
        transientFlagFailures.add(url);
        warnings.push(`Transient 503 loading flag asset: ${url}`);
      } else badResponses.push(`${response.status()} ${url}`);
    }
  });

  const response = await page.goto(URL, { waitUntil: 'domcontentloaded', timeout: 90000 });
  await page.waitForFunction(() => {
    const loading = document.getElementById('loading');
    const error = document.getElementById('error');
    return loading?.hidden || (error && !error.hidden);
  }, { timeout: 120000 });
  await new Promise((resolve) => setTimeout(resolve, 1500));

  // Exercise country selection/audio controls and country flight controls in
  // the deployed browser, not only static markup.
  const interaction = {};
  try {
    await page.click('#btnQuiz');
    await page.waitForSelector('#gameMenu:not([hidden])');
    interaction.easyGameModes = await page.$$eval('#gameModes [data-game]', buttons => buttons.map(button => button.dataset.game));
    await page.click('[data-game-age="older"]');
    interaction.olderGameModes = await page.$$eval('#gameModes [data-game]', buttons => buttons.map(button => button.dataset.game));
    await page.click('#gameModes [data-game="capital"]');
    await page.waitForSelector('#quiz.show[data-mode="capital"]');
    interaction.capitalGameChoices = await page.$$eval('#quiz [data-q="opts"] button', buttons => buttons.length);
    await page.click('#quiz [data-close]');
    await page.waitForFunction(() => !document.getElementById('quiz').classList.contains('show'));
    await page.click('#btnQuiz');
    await page.waitForSelector('#gameMenu:not([hidden])');
    await page.click('#gameModes [data-game="touch"]');
    await page.waitForSelector('#quiz.show.touch-mode[data-mode="touch"]');
    interaction.touchGameStarted = true;
    await page.click('#quiz [data-close]');
    await page.waitForFunction(() => !document.getElementById('quiz').classList.contains('show'));

    await page.click('#btnCountries');
    await page.waitForSelector('#countryDrawer.open');
    await page.waitForFunction(() => document.querySelectorAll('.countryAudio').length > 200);
    interaction.countryAudioButtons = await page.$$eval('.countryAudio', buttons => buttons.length);
    interaction.detailPanelRemoved = await page.evaluate(() => !document.querySelector('#sheet, .tabs'));
    await page.click('#countryList .countryRow[data-iso="VNM"]');
    await page.waitForSelector('#card.show');
    interaction.selectedCountry = await page.$eval('#cName', element => element.textContent);
    await page.waitForFunction(() => {
      const shade = getComputedStyle(document.getElementById('countryShade'));
      return shade.display === 'none' || shade.visibility === 'hidden';
    });
    await page.click('#btnCountries');
    await page.waitForSelector('#countryDrawer.open');
    await page.click('#countryList .countryRow.active');
    await page.waitForFunction(() => !document.getElementById('card').classList.contains('show'));
    interaction.selectionToggle = await page.evaluate(() => ({
      cardClosed: !document.getElementById('card').classList.contains('show'),
      activeCountries: document.querySelectorAll('.countryRow.active').length,
    }));
    await page.waitForFunction(() => {
      const shade = getComputedStyle(document.getElementById('countryShade'));
      return shade.display === 'none' || shade.visibility === 'hidden';
    });

    await page.click('#btnFlights');
    await page.waitForSelector('#flightPanel:not([hidden])');
    await page.waitForFunction(() => {
      const panel = document.getElementById('flightPanel');
      const button = document.getElementById('flightStart');
      const rect = button.getBoundingClientRect();
      const top = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
      return !panel.hidden && rect.width > 0 && rect.height > 0
        && (top === button || button.contains(top));
    }, { timeout: 10000 });
    await page.select('#flightFrom', 'BRN');
    await page.select('#flightTo', 'KOR');
    await page.click('#flightStart');
    await page.waitForFunction(() => document.getElementById('flightPanel').hidden && !document.getElementById('flightHud').hidden);
    interaction.flightStarted = true;
    interaction.flightCountries = await page.evaluate(() => ({ from: document.getElementById('flightFrom').value, to: document.getElementById('flightTo').value }));
    interaction.flightDurationSeconds = await page.evaluate(() => Number(document.getElementById('flightPanel').dataset.flightDurationSeconds));
    await page.waitForFunction(() => Number(document.getElementById('flightPanel').dataset.flightProgress) > 0);
    interaction.firstProgress = await page.evaluate(() => Number(document.getElementById('flightPanel').dataset.flightProgress));
    await new Promise(resolve => setTimeout(resolve, 500));
    interaction.flightProgress = await page.evaluate(() => Number(document.getElementById('flightPanel').dataset.flightProgress));
    await page.click('#btnFlights');
    await page.click('#flightStop');
    interaction.flightStopped = await page.evaluate(() => document.getElementById('flightHud').hidden);
  } catch (error) {
    errors.push(`[interaction] ${error.stack || error.message}`);
  }

  const state = await page.evaluate(() => ({
    url: location.href,
    title: document.title,
    loadingHidden: document.getElementById('loading')?.hidden ?? false,
    errorVisible: !(document.getElementById('error')?.hidden ?? true),
    errorText: document.getElementById('errorMsg')?.textContent || '',
    canvasCount: document.querySelectorAll('#stage canvas').length,
    glbRequests: performance.getEntriesByType('resource')
      .filter((entry) => entry.name.endsWith('/src/earth-cartoon.glb')
        || entry.name.endsWith('/assets/models/animals/animal_fox.glb')
        || entry.name.endsWith('/assets/models/animals/animal_owl.glb')
        || entry.name.endsWith('/assets/models/animals/animal_cat.glb'))
      .map((entry) => ({ name: entry.name, bytes: entry.transferSize })),
  }));

  if (state.glbRequests.length < 4) errors.push('Scene and animal GLB requests missing from browser resource timing.');
  if (interaction.easyGameModes?.length !== 9 || interaction.olderGameModes?.length !== 11
      || !interaction.olderGameModes.includes('touch') || !interaction.olderGameModes.includes('capital')
      || interaction.capitalGameChoices !== 3 || !interaction.touchGameStarted) {
    errors.push('The restored age-based game menu or its question modes failed.');
  }
  if (!interaction.detailPanelRemoved || interaction.countryAudioButtons <= 200) {
    errors.push('The detail panel should be removed and every country should expose an audio action.');
  }
  if (!interaction.selectionToggle?.cardClosed || interaction.selectionToggle.activeCountries !== 0) {
    errors.push('Toggling the selected country did not clear the quick card and selection.');
  }
  // The BRN–KOR anchors on the mobile map are 0.5851 radians apart.
  // flight.js budgets five seconds plus six seconds per radian.
  const expectedDuration = 5 + 6 * 0.5851;
  const advanced = interaction.flightProgress - interaction.firstProgress;
  if (!interaction.flightStarted || !interaction.flightStopped
      || interaction.flightCountries?.from !== 'BRN' || interaction.flightCountries?.to !== 'KOR'
      || !(Math.abs(interaction.flightDurationSeconds - expectedDuration) < 0.05)
      || !(advanced > 0 && advanced < 0.1 && interaction.flightProgress < 1)) {
    errors.push('BRN–KOR should advance gradually over the distance-based flight duration (~8.51 s).');
  }
  const result = {
    status: response?.status() ?? null,
    state,
    interaction,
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
