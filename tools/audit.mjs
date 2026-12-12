/* Fast offline project audit: JS syntax, local module/asset references, CSS
   structure/tokens, and unresolved Git LFS pointers. Does not need a browser. */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { extname, join, relative, resolve, isAbsolute, sep } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const WEB = join(ROOT, 'web');
const failures = [];
const warnings = [];

function walk(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const path = join(dir, entry.name);
    return entry.isDirectory() ? walk(path) : [path];
  });
}
function existsLocal(fromFile, target) {
  const path = resolve(join(fromFile, '..'), target);
  const rel = relative(ROOT, path);
  return rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel)
    && !!statSync(path, { throwIfNoEntry: false })?.isFile();
}

const sources = [...walk(join(WEB, 'src')), ...walk(join(ROOT, 'tools'))]
  .filter(path => ['.js', '.mjs'].includes(extname(path)));
for (const path of sources) {
  const result = spawnSync(process.execPath, ['--check', path], { encoding: 'utf8' });
  if (result.status !== 0) failures.push(`${relative(ROOT, path)}: ${result.stderr.trim()}`);

  const code = readFileSync(path, 'utf8');
  for (const match of code.matchAll(/(?:from\s*|import\s*\()['"](\.\.?\/[^'"]+)['"]/g)) {
    if (!existsLocal(path, match[1])) failures.push(`${relative(ROOT, path)}: missing module ${match[1]}`);
  }
}

const htmlPath = join(WEB, 'index.html');
const html = readFileSync(htmlPath, 'utf8');
for (const match of html.matchAll(/(?:src|href)="([^"#][^"]*)"/g)) {
  const ref = match[1];
  if (/^(?:[a-z]+:|\/\/)/i.test(ref)) continue;
  if (!existsLocal(htmlPath, ref)) failures.push(`web/index.html: missing local asset ${ref}`);
}

const stylesheets = ['styles.css', 'fonts.css'].map(name => join(WEB, 'src', name));
const cssTexts = stylesheets.map(path => [path, readFileSync(path, 'utf8')]);
const cssVars = new Set(cssTexts.flatMap(([, text]) =>
  [...text.matchAll(/(--[\w-]+)\s*:/g)].map(match => match[1])));
for (const [cssPath, css] of cssTexts) {
  const name = relative(ROOT, cssPath);
  if (css.split('{').length !== css.split('}').length) failures.push(`${name}: unbalanced CSS braces`);
  for (const match of css.matchAll(/url\(\s*['"]?([^)'"\s]+)['"]?\s*\)/g)) {
    const ref = match[1];
    if (/^(?:data:|[a-z]+:|\/\/)/i.test(ref)) continue;
    if (!existsLocal(cssPath, ref)) failures.push(`${name}: missing local asset ${ref}`);
  }
  for (const match of css.matchAll(/var\((--[\w-]+)/g)) {
    if (!cssVars.has(match[1])) failures.push(`${name}: undefined design token ${match[1]}`);
  }
  for (const match of css.matchAll(/(--[\w-]+)\s*:\s*var\((--[\w-]+)/g)) {
    if (match[1] === match[2]) failures.push(`${name}: self-referential design token ${match[1]}`);
  }
}

const audioIndexPath = join(WEB, 'audio', 'countries', 'index.json');
let audioCount = 0;
if (statSync(audioIndexPath, { throwIfNoEntry: false })?.isFile()) {
  try {
    const audioIndex = JSON.parse(readFileSync(audioIndexPath, 'utf8'));
    const entries = Object.entries(audioIndex.files || {});
    audioCount = entries.length;
    for (const [iso3, file] of entries) {
      if (!/^[A-Z]{3}$/.test(iso3) || typeof file !== 'string' || file !== `${iso3}.mp3`) {
        failures.push(`web/audio/countries/index.json: invalid audio entry for ${iso3}`);
      } else if (!existsLocal(audioIndexPath, file)) {
        failures.push(`web/audio/countries/index.json: missing clip ${file}`);
      }
    }
  } catch (error) {
    failures.push(`web/audio/countries/index.json: ${error.message}`);
  }
}

const lfsPointers = [...walk(WEB)].filter(path => {
  try { return readFileSync(path).subarray(0, 80).toString('utf8').startsWith('version https://git-lfs.github.com/spec/v1'); }
  catch { return false; }
});
if (lfsPointers.length) {
  const priority = lfsPointers.filter(path => /earth-cartoon\.glb|\.(?:woff2|png)$/i.test(path));
  priority.sort((a, b) => Number(!a.endsWith('earth-cartoon.glb')) - Number(!b.endsWith('earth-cartoon.glb')));
  const examples = [...priority, ...lfsPointers.filter(path => !priority.includes(path))]
    .slice(0, 5).map(path => relative(ROOT, path)).join(', ');
  warnings.push(`${lfsPointers.length} Git LFS pointer(s) have no binary payload; examples: ${examples}.`);
}

console.log(`Audited ${sources.length} JavaScript modules, index.html, ${stylesheets.length} stylesheets, and ${audioCount} country audio clips.`);
for (const warning of warnings) console.warn(`WARN: ${warning}`);
for (const failure of failures) console.error(`FAIL: ${failure}`);
if (failures.length) process.exitCode = 1;
else console.log('Audit passed.');
