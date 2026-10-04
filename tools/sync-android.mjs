/* Đồng bộ web/ sang assets/www của dự án Android, rồi sinh lại icon launcher.
   Chạy: node tools/sync-android.mjs                                          */
import { cpSync, mkdirSync, rmSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');
const web = join(root, 'web');
const assets = join(root, 'android', 'app', 'src', 'main', 'assets', 'www');
const res = join(root, 'android', 'app', 'src', 'main', 'res');

if (!existsSync(join(web, 'index.html'))) {
  console.error('Không thấy web/index.html — hãy chạy từ đúng thư mục dự án.');
  process.exit(1);
}

// Xoá sạch trước để không sót tệp cũ (rất dễ xảy ra khi đổi tên module).
rmSync(assets, { recursive: true, force: true });
mkdirSync(assets, { recursive: true });
cpSync(web, assets, { recursive: true });

console.log('Đã đồng bộ web/ -> android/app/src/main/assets/www');

// Icon launcher: sinh từ icon.svg, đặt đúng tên/chuẩn Android để hệ thống
// tự thu nhỏ cho từng màn hình.
const sizes = [
  ['mipmap-mdpi', 48], ['mipmap-hdpi', 72], ['mipmap-xhdpi', 96],
  ['mipmap-xxhdpi', 144], ['mipmap-xxxhdpi', 192],
];
const sharp = (await import('sharp')).default;
const svg = readFileSync(join(web, 'icons', 'icon.svg'));

for (const [dir, px] of sizes) {
  const out = join(res, dir);
  mkdirSync(out, { recursive: true });
  await sharp(svg, { density: 384 }).resize(px, px)
    .png({ compressionLevel: 9 }).toFile(join(out, 'ic_launcher.png'));
  // Icon thích ứng với launcher có nền riêng: bo tròn + nền đặc.
  await sharp(svg, { density: 384 })
    .resize(Math.round(px * 0.8), Math.round(px * 0.8))
    .extend({
      top: Math.round(px * 0.1), bottom: Math.round(px * 0.1),
      left: Math.round(px * 0.1), right: Math.round(px * 0.1),
      background: { r: 7, g: 18, b: 27, alpha: 1 },
    })
    .png({ compressionLevel: 9 }).toFile(join(out, 'ic_launcher_round.png'));

  // Foreground của icon thích ứng: quả địa cầu co lại còn ~62% khung,
  // nằm trong vùng an toàn mà launcher Android cắt theo.
  const inner = Math.round(px * 0.62);
  const pad = Math.floor((px - inner) / 2);
  await sharp(svg, { density: 384 })
    .resize(inner, inner)
    .extend({
      top: pad, bottom: px - inner - pad,
      left: pad, right: px - inner - pad,
      background: { r: 0, g: 0, b: 0, alpha: 0 },
    })
    .png({ compressionLevel: 9 })
    .toFile(join(out, 'ic_launcher_foreground.png'));

  console.log(`  ${dir}/ (${px}px)`);
}

console.log('Xong.');