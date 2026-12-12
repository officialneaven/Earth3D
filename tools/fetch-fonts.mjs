/* Tải font woff2 từ Google Fonts về web/fonts và sinh web/src/fonts.css.
   Mục đích: bỏ phụ thuộc mạng lúc chạy. Chạy: node tools/fetch-fonts.mjs */
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const outDir = join(root, 'web', 'fonts');
const cssOut = join(root, 'web', 'src', 'fonts.css');
const API = 'https://fonts.googleapis.com/css2?family=DM+Sans:wght@400;500;600;700&family=Orbitron:wght@500;700;900&family=Syne:wght@600;700;800&display=swap';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36';

const css = await (await fetch(API, { headers: { 'User-Agent': UA } })).text();
const blocks = css.split('/* ').filter(b => b.includes('@font-face'));
const faces = [];
let n = 0;

for (const block of blocks) {
  const subset = (block.match(/^([^*]+)\*\//) || [])[1]?.trim() || 'latin';
  const family = (block.match(/font-family:\s*'([^']+)'/) || [])[1];
  const weight = (block.match(/font-weight:\s*(\d+)/) || [])[1];
  const style = (block.match(/font-style:\s*(\w+)/) || [])[1] || 'normal';
  const url = (block.match(/url\((https:[^)]+\.woff2)\)/) || [])[1];
  const range = (block.match(/unicode-range:\s*([^;]+);/) || [])[1];
  if (!family || !weight || !url) continue;
  if (subset !== 'latin') continue; // chỉ cần bộ latin cho tiếng Việt không dấu + tiếng Anh
  n++;
  const file = `${family.replace(/\s+/g, '-').toLowerCase()}-${weight}-${n}.woff2`;
  const buf = Buffer.from(await (await fetch(url, { headers: { 'User-Agent': UA } })).arrayBuffer());
  await writeFile(join(outDir, file), buf);
  faces.push(`@font-face{font-family:'${family}';font-style:${style};font-weight:${weight};font-display:swap;`
    + `src:url('../fonts/${file}') format('woff2');${range ? `unicode-range:${range};` : ''}}`);
}

await mkdir(outDir, { recursive: true });
await writeFile(cssOut, '/* Sinh bởi tools/fetch-fonts.mjs — không sửa tay. */\n' + faces.join('\n') + '\n');
console.log(`Đã tải ${faces.length} file font vào web/fonts, ghi ${cssOut}`);
