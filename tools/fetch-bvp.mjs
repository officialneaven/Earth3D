/* Tải Be Vietnam Pro từ Google Fonts về máy, sinh web/src/fonts.css.
   Chạy: node tools/fetch-bvp.mjs  */
import fs from 'node:fs/promises';
import path from 'node:path';

const WEIGHTS = [400, 500, 600, 700, 800];
const OUT = 'web/fonts';
const CSS = 'web/src/fonts.css';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 '
  + '(KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';

await fs.mkdir(OUT, { recursive: true });

const url = 'https://fonts.googleapis.com/css2?'
  + WEIGHTS.map(w => `family=Be+Vietnam+Pro:wght@${w}`).join('&')
  + '&display=swap';
const css = await (await fetch(url, { headers: { 'User-Agent': UA } })).text();

const blocks = css.split('@font-face').slice(1);
const files = [];
for (const [i, block] of blocks.entries()) {
  const weight = /font-weight:\s*(\d+)/.exec(block)?.[1] || '400';
  const range = /unicode-range:\s*([^;]+);/.exec(block)?.[1]?.trim() || '';
  const src = /url\((https:[^)]+)\)/.exec(block)?.[1];
  if (!src) continue;
  const subset = /U\+1EA0/i.test(range) || /U\+0102/i.test(range) ? 'viet'
    : /U\+0100/i.test(range) ? 'latinext' : 'latin';
  const name = `bvp-${weight}-${subset}.woff2`;
  const buf = Buffer.from(await (await fetch(src)).arrayBuffer());
  await fs.writeFile(path.join(OUT, name), buf);
  files.push({ weight, range, name, bytes: buf.length });
  console.log(name, buf.length, 'bytes');
}

const out = ['/* Sinh bởi tools/fetch-bvp.mjs — không sửa tay. */'];
for (const f of files) {
  out.push(`@font-face{font-family:'Be Vietnam Pro';font-style:normal;font-weight:${f.weight};`
    + `font-display:swap;src:url('../fonts/${f.name}') format('woff2');`
    + (f.range ? `unicode-range:${f.range};` : '') + '}');
}
await fs.writeFile(CSS, out.join('\n') + '\n');

/* Xoá font cũ không còn dùng. */
try {
  for (const f of await fs.readdir(OUT)) {
    if (/^(dm-sans|orbitron|syne)-/.test(f)) await fs.unlink(path.join(OUT, f));
  }
} catch { /* bỏ qua */ }

console.log('fonts:', files.length, '->', CSS);
