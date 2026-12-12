/* Máy chủ tĩnh tối giản cho phát triển — không phụ thuộc thư viện ngoài.
   Mục đích: ES module và fetch cần giao thức http, mở index.html bằng
   file:// sẽ hỏng. Chạy: node tools/serve.mjs [cổng]                      */
import { createServer } from 'node:http';
import { createReadStream, statSync } from 'node:fs';
import { extname, join, resolve, relative, isAbsolute, dirname, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const ROOT = join(here, '..', 'web');
const PORT = Number(process.argv[2] || process.env.PORT || 8899);
const HOST = process.env.HOST || '0.0.0.0';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.glb': 'model/gltf-binary',
  '.woff2': 'font/woff2',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.ico': 'image/x-icon',
};

createServer((req, res) => {
  let p;
  try {
    p = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
  } catch {
    res.writeHead(400).end('Bad Request');
    return;
  }
  if (p === '/') p = '/index.html';
  // Resolve against the web root and reject sibling-prefix/path-traversal paths.
  const file = resolve(ROOT, `.${p}`);
  const rel = relative(ROOT, file);
  if (rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel)) {
    res.writeHead(403).end('Forbidden');
    return;
  }
  try {
    const st = statSync(file);
    if (st.isDirectory()) throw new Error('dir');
    res.writeHead(200, {
      'Content-Type': MIME[extname(file).toLowerCase()] || 'application/octet-stream',
      'Content-Length': st.size,
      // Không cache để lúc phát triển luôn thấy bản mới.
      'Cache-Control': 'no-store',
    });
    createReadStream(file).pipe(res);
  } catch {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' })
      .end('404 Không tìm thấy: ' + p);
  }
}).listen(PORT, HOST, () => {
  console.log(`Earth3D đang chạy tại cổng ${PORT} (bind ${HOST})`);
  console.log(`Thư mục gốc: ${ROOT}`);
});
