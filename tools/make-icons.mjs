/* Sinh icon PNG cho manifest + launcher Android từ icon.svg gốc.
   Chạy: node tools/make-icons.mjs                                            */
import sharp from 'sharp';
import { readFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const icons = join(here, '..', 'web', 'icons');
mkdirSync(icons, { recursive: true });

const svg = readFileSync(join(icons, 'icon.svg'));

// Icon thường: bo góc đúng như SVG.
for (const size of [192, 512]) {
  await sharp(svg, { density: 384 })
    .resize(size, size)
    .png({ compressionLevel: 9 })
    .toFile(join(icons, `icon-${size}.png`));
  console.log(`icon-${size}.png`);
}

// Icon maskable: phần nội dung phải nằm trong vùng an toàn 80% (bo tròn mạnh hơn
// vì launcher Android có thể cắt theo nhiều hình thể khác nhau).
await sharp(svg, { density: 384 })
  .resize(410, 410)
  .extend({
    top: 51, bottom: 51, left: 51, right: 51,
    background: { r: 7, g: 18, b: 27, alpha: 1 },
  })
  .png({ compressionLevel: 9 })
  .toFile(join(icons, 'icon-maskable.png'));
console.log('icon-maskable.png');

console.log('Xong.');