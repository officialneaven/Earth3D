// Build-time tool: snapshots the six World Bank indicators the globe reads so the
// app never needs a live API call at runtime. Run with: node tools/fetch-wb-data.mjs
import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const OUT = resolve(here, '../web/data/wb-snapshot.json');

// Keys must match WB in src/data.js. Values are the World Bank indicator codes.
const INDICATORS = {
  pop: 'SP.POP.TOTL',
  gdp: 'NY.GDP.MKTP.CD',
  life: 'SP.DYN.LE00.IN',
  urban: 'SP.URB.TOTL.IN.ZS',
  growth: 'SP.POP.GROW',
  forest: 'AG.LND.FRST.ZS',
};

async function load(indicator) {
  const url = `https://api.worldbank.org/v2/country/all/indicator/${indicator}` +
    `?format=json&mrnev=1&per_page=400`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${indicator}: HTTP ${res.status}`);
  const body = await res.json();
  if (!Array.isArray(body) || !Array.isArray(body[1])) {
    throw new Error(`${indicator}: unexpected payload shape`);
  }
  const out = {};
  for (const row of body[1]) {
    const iso = row.countryiso3code;
    if (!iso || row.value == null) continue;
    const value = Number(row.value);
    if (!Number.isFinite(value)) continue;
    out[iso] = { v: value, y: Number(row.date) };
  }
  return out;
}

const indicators = {};
for (const [key, code] of Object.entries(INDICATORS)) {
  process.stdout.write(`fetching ${code} ... `);
  indicators[key] = await load(code);
  console.log(`${Object.keys(indicators[key]).length} rows`);
}

const payload = {
  meta: {
    generated: new Date().toISOString().slice(0, 10),
    source: 'World Bank Open Data (api.worldbank.org)',
    note: 'mrnev=1 keeps the most recent non-empty value per country.',
  },
  indicators,
};

mkdirSync(dirname(OUT), { recursive: true });
writeFileSync(OUT, JSON.stringify(payload));
console.log(`wrote ${OUT}`);